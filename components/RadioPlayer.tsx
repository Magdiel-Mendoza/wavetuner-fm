import React, { useRef, useState, useEffect, useCallback } from 'react';
import { Play, Square, Volume2, VolumeX, Radio, Mic, Download, AlertCircle, Settings, CalendarClock, Clock, Timer, X, Share2, Sun, Moon, Palette, Info, Cpu, User, Sparkles, Calendar, Check } from 'lucide-react';
import { Station } from '../types.ts';

// Importar lamejs solo si está disponible (evita errores en entornos sin window)
let Mp3Encoder: any = null;
if (typeof window !== 'undefined') {
  try {
    const lamejs = require('lamejs');
    Mp3Encoder = lamejs.Mp3Encoder;
  } catch (e) {
    console.warn("lamejs no disponible");
  }
}

interface RadioPlayerProps {
  station: Station | null;
  onThemeToggle?: () => void;
  currentTheme?: 'dark' | 'light';
  allStations?: Station[];
  onStationSelect?: (station: Station) => void;
}

const APP_VERSION = "2.5.5";
const VERSION_DATE = "29 de enero de 2026";
const QUALITY_STORAGE_KEY = 'wavetuner_quality_pref';
const RECORDING_QUALITIES = [
  { id: 'std', label: 'Estándar (128 kbps)', bits: 128000 },
  { id: 'high', label: 'Alta (256 kbps)', bits: 256000 },
  { id: 'max', label: 'Máxima (320 kbps)', bits: 320000 },
];

type Schedule = {
  type: 'timer' | 'schedule' | 'date';
  start?: number;
  end?: number;
  duration?: number;
  stationId?: string;
  days?: number[]; // 0-6 (Sun-Sat)
};

const DAYS_SHORT = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];

const Visualizer: React.FC<{ isPlaying: boolean }> = ({ isPlaying }) => {
  return (
    <div className="flex gap-1 justify-center w-full max-w-xs">
      {[...Array(12)].map((_, i) => (
        <div
          key={i}
          className={`visualizer-bar ${isPlaying ? 'animate-bar-grow' : 'h-[10%]'}`}
          style={{
            animationDelay: `${i * 0.1}s`,
            animationDuration: `${0.8 + Math.random()}s`
          }}
        />
      ))}
    </div>
  );
};

const RadioPlayer: React.FC<RadioPlayerProps> = ({ 
  station, 
  onThemeToggle, 
  currentTheme = 'dark',
  allStations = [],
  onStationSelect 
}) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const activeScheduleRef = useRef<Schedule | null>(null);
  const isStoppingRef = useRef(false);
  const shouldAutoSaveRef = useRef(false);
  const recordingDurationRef = useRef(0);
  const isRecordingRef = useRef(false);
  const recordedSamplesRef = useRef<Float32Array[]>([]); // Para MP3

  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(0.7);
  const [isMuted, setIsMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordedChunks, setRecordedChunks] = useState<Blob[]>([]);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const recordingTimerRef = useRef<number | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showScheduler, setShowScheduler] = useState(false);
  const [recordingQuality, setRecordingQuality] = useState(() => {
    const saved = localStorage.getItem(QUALITY_STORAGE_KEY);
    return saved ? parseInt(saved) : RECORDING_QUALITIES[1].bits;
  });
  const [activeSchedule, setActiveSchedule] = useState<Schedule | null>(null);
  const [schedMode, setSchedMode] = useState<'duration' | 'time'>('duration');
  const [schedDurationInput, setSchedDurationInput] = useState('30');
  const [schedRecurrence, setSchedRecurrence] = useState<'daily' | 'date'>('daily');
  const [schedDate, setSchedDate] = useState('');
  const [schedStartTime, setSchedStartTime] = useState('');
  const [schedEndTime, setSchedEndTime] = useState('');
  const [schedStationId, setSchedStationId] = useState('');
  const [schedDays, setSchedDays] = useState<number[]>([1,2,3,4,5]);

  useEffect(() => {
    localStorage.setItem(QUALITY_STORAGE_KEY, recordingQuality.toString());
  }, [recordingQuality]);

  useEffect(() => {
    recordingDurationRef.current = recordingDuration;
  }, [recordingDuration]);

  useEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  useEffect(() => {
    activeScheduleRef.current = activeSchedule;
  }, [activeSchedule]);

  useEffect(() => {
    if (station && !schedStationId) {
      setSchedStationId(station.id);
    }
  }, [station, schedStationId]);

  const resolveStreamUrl = useCallback((url: string) => {
    if (url.includes('ffhchannels/mp3/hq80er.m3u')) {
      return 'https://mp3.ffh.de/ffhchannels/hq80er.mp3';
    }
    if (window.location.protocol === 'https:' && url.startsWith('http:')) {
      return url.replace('http:', 'https:');
    }
    return url;
  }, []);

  // ✅ Función de guardado en MP3 (si está disponible) o WebM
  const saveRecording = useCallback((chunks?: Blob[]) => {
    const dataToSave = chunks || recordedChunks;
    const samples = recordedSamplesRef.current;

    if (samples.length > 0 && Mp3Encoder) {
      // --- Guardar en MP3 ---
      try {
        const totalLength = samples.reduce((sum, arr) => sum + arr.length, 0);
        const fullBuffer = new Float32Array(totalLength);
        let offset = 0;
        for (const chunk of samples) {
          fullBuffer.set(chunk, offset);
          offset += chunk.length;
        }

        const mp3encoder = new Mp3Encoder(1, 44100, Math.round(recordingQuality / 1000));
        const mp3Data = mp3encoder.encodeBuffer(fullBuffer);
        const mp3End = mp3encoder.flush();

        const uint8Array = new Uint8Array(mp3Data.length + mp3End.length);
        uint8Array.set(mp3Data, 0);
        uint8Array.set(mp3End, mp3Data.length);

        const blob = new Blob([uint8Array], { type: 'audio/mpeg' });
        const url = URL.createObjectURL(blob);

        const now = new Date();
        const d = now.getDate().toString().padStart(2, '0');
        const m = (now.getMonth() + 1).toString().padStart(2, '0');
        const y = now.getFullYear();
        const dateStr = `${d}-${m}-${y}`;
        const hh = now.getHours().toString().padStart(2, '0');
        const mm = now.getMinutes().toString().padStart(2, '0');
        const ss = now.getSeconds().toString().padStart(2, '0');
        const timeStr = `${hh}-${mm}-${ss}`;
        const stName = station?.name?.replace(/[^a-zA-Z0-9]/g, '_') || 'Radio';
        const filename = `${stName}-${dateStr}-${timeStr}.mp3`;

        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        console.error("Error al guardar MP3:", err);
        alert("Error al guardar MP3. Guardando en WebM...");
        saveAsWebM(dataToSave);
      }
    } else {
      // --- Guardar en WebM ---
      saveAsWebM(dataToSave);
    }

    recordedSamplesRef.current = [];
    setRecordedChunks([]);
    setRecordingDuration(0);
    recordingDurationRef.current = 0;
  }, [recordedChunks, recordingQuality, station?.name]);

  const saveAsWebM = (chunks: Blob[]) => {
    if (chunks.length === 0) return;
    const blob = new Blob(chunks, { type: 'audio/webm' });
    const url = URL.createObjectURL(blob);

    const now = new Date();
    const d = now.getDate().toString().padStart(2, '0');
    const m = (now.getMonth() + 1).toString().padStart(2, '0');
    const y = now.getFullYear();
    const dateStr = `${d}-${m}-${y}`;
    const hh = now.getHours().toString().padStart(2, '0');
    const mm = now.getMinutes().toString().padStart(2, '0');
    const ss = now.getSeconds().toString().padStart(2, '0');
    const timeStr = `${hh}-${mm}-${ss}`;
    const stName = station?.name || 'Radio';
    const filename = `${stName}-${dateStr}-${timeStr}.webm`;

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const stopRecording = useCallback(() => {
    if (isStoppingRef.current) return;
    isStoppingRef.current = true;
    setIsRecording(false);
    isRecordingRef.current = false;

    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      isStoppingRef.current = false;
      shouldAutoSaveRef.current = false;
    }
  }, []);

  const startRecording = useCallback(() => {
    if (!audioRef.current || isStoppingRef.current) return;
    if (audioRef.current.paused) {
      audioRef.current.play().catch(() => setError("Inicie la reproducción para grabar."));
    }
    setRecordedChunks([]);
    recordedSamplesRef.current = [];
    setRecordingDuration(0);
    recordingDurationRef.current = 0;

    try {
      const stream = (audioRef.current as any).captureStream 
        ? (audioRef.current as any).captureStream() 
        : (audioRef.current as any).mozCaptureStream 
        ? (audioRef.current as any).mozCaptureStream() 
        : null;
      
      if (!stream) throw new Error("API de captura no disponible.");

      // Si hay soporte para AudioContext, capturar samples para MP3
      if (Mp3Encoder && window.AudioContext) {
        const audioContext = new AudioContext();
        const source = audioContext.createMediaStreamSource(stream);
        const bufferSize = 4096;
        const processor = audioContext.createScriptProcessor(bufferSize, 1, 1);
        
        processor.onaudioprocess = (e) => {
          const input = e.inputBuffer.getChannelData(0);
          recordedSamplesRef.current.push(new Float32Array(input));
        };
        
        source.connect(processor);
        processor.connect(audioContext.destination);
      }

      const options: MediaRecorderOptions = { audioBitsPerSecond: recordingQuality };
      const mediaRecorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = mediaRecorder;

      const chunks: Blob[] = [];
      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data);
          setRecordedChunks(prev => [...prev, event.data]);
        }
      };

      mediaRecorder.onstart = () => {
        setIsRecording(true);
        isRecordingRef.current = true;
        recordingTimerRef.current = window.setInterval(() => {
          setRecordingDuration(prev => prev + 1);
        }, 1000);
      };

      mediaRecorder.onstop = () => {
        setIsRecording(false);
        isRecordingRef.current = false;
        
        if (recordingTimerRef.current) { 
          clearInterval(recordingTimerRef.current); 
          recordingTimerRef.current = null; 
        }
        
        if (shouldAutoSaveRef.current) {
          saveRecording([...chunks]);
          shouldAutoSaveRef.current = false;
        }
        
        setRecordingDuration(0);
        recordingDurationRef.current = 0;
        isStoppingRef.current = false;
      };

      mediaRecorder.start(1000);
    } catch (err) {
      setError("Error de seguridad: Protocolo no compatible para grabación.");
      setIsRecording(false);
      isRecordingRef.current = false;
      isStoppingRef.current = false;
    }
  }, [recordingQuality, saveRecording]);

  // Monitor del Programador Estable
  useEffect(() => {
    const checkSchedule = () => {
      const schedule = activeScheduleRef.current;
      if (!schedule) return;
      const now = new Date();
      const nowMs = now.getTime();

      if (schedule.type === 'timer' && schedule.duration) {
        if (isRecordingRef.current && recordingDurationRef.current >= schedule.duration) {
          setActiveSchedule(null);
          activeScheduleRef.current = null;
          shouldAutoSaveRef.current = true;
          stopRecording();
          return;
        }
      }

      if ((schedule.type === 'schedule' || schedule.type === 'date') && schedule.start && schedule.end) {
        const isRightTime = nowMs >= schedule.start && nowMs < schedule.end;
        let isRightDay = true;
        if (schedule.type === 'schedule' && schedule.days) {
          isRightDay = schedule.days.includes(now.getDay());
        }

        if (isRightTime && isRightDay) {
          if (!isRecordingRef.current && !isLoading && !isStoppingRef.current) {
            if (schedule.stationId && station?.id !== schedule.stationId && onStationSelect && allStations) {
              const targetStation = allStations.find(s => s.id === schedule.stationId);
              if (targetStation) onStationSelect(targetStation);
            } else {
              startRecording();
            }
          }
        } else if (isRecordingRef.current && nowMs >= schedule.end) {
          setActiveSchedule(null);
          activeScheduleRef.current = null;
          shouldAutoSaveRef.current = true;
          stopRecording();
        } else if (nowMs >= schedule.end && schedule.type === 'date') {
          setActiveSchedule(null);
          activeScheduleRef.current = null;
        }
      }
    };

    const intervalId = setInterval(checkSchedule, 1000);
    return () => clearInterval(intervalId);
  }, [station, allStations, onStationSelect, isLoading, startRecording, stopRecording]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: station?.name || 'WaveTuner FM',
        artist: isPlaying ? 'En Vivo' : 'Pausado',
        album: 'WaveTuner Radio',
        artwork: [{ src: 'https://cdn-icons-png.flaticon.com/512/5695/5695026.png', sizes: '512x512', type: 'image/png' }]
      });
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => togglePlay());
    }

    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onLoadStart = () => { setIsLoading(true); setError(null); };
    const onCanPlay = () => { setIsLoading(false); setError(null); };
    const onError = () => { setIsLoading(false); setIsPlaying(false); stopRecording(); };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('loadstart', onLoadStart);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('loadstart', onLoadStart);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('error', onError);
    };
  }, [station, isPlaying, stopRecording]);

  useEffect(() => {
    stopRecording();
    setError(null);
    if (audioRef.current) {
      audioRef.current.pause();
      if (station) {
        const urlToPlay = resolveStreamUrl(station.url);
        audioRef.current.src = urlToPlay;
        audioRef.current.load();
        audioRef.current.play().catch(() => {});
      }
    }
  }, [station?.id, station?.url, resolveStreamUrl, stopRecording]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = isMuted ? 0 : volume;
  }, [volume, isMuted]);

  const togglePlay = useCallback(() => {
    if (!audioRef.current || !station) return;
    if (isPlaying) {
      audioRef.current.pause();
    } else {
      audioRef.current.play().catch(() => setError("Error al conectar."));
    }
  }, [isPlaying, station]);

  const applySchedule = () => {
    if (schedMode === 'duration') {
      const secs = parseInt(schedDurationInput) * 60;
      setActiveSchedule({ type: 'timer', duration: secs });
      setShowScheduler(false);
      setTimeout(() => startRecording(), 100);
    } else {
      if (!schedStartTime || !schedEndTime) return;
      const [sH, sM] = schedStartTime.split(':').map(Number);
      const [eH, eM] = schedEndTime.split(':').map(Number);
      let start = new Date();
      let end = new Date();
      
      if (schedRecurrence === 'date' && schedDate) {
        const [y, m, d] = schedDate.split('-').map(Number);
        start.setFullYear(y, m - 1, d);
        end.setFullYear(y, m - 1, d);
      }
      
      start.setHours(sH, sM, 0, 0);
      end.setHours(eH, eM, 0, 0);
      if (end < start) end.setDate(end.getDate() + 1);

      setActiveSchedule({
        type: schedRecurrence === 'date' ? 'date' : 'schedule',
        start: start.getTime(),
        end: end.getTime(),
        stationId: schedStationId,
        days: schedRecurrence === 'daily' ? schedDays : undefined
      });
      setShowScheduler(false);
    }
  };

  const toggleDay = (day: number) => {
    setSchedDays(prev => prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]);
  };

  const formatDuration = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const getRemainingTime = () => {
    if (!activeSchedule) return null;
    if (activeSchedule.type === 'timer' && activeSchedule.duration) {
      return Math.max(0, activeSchedule.duration - recordingDuration);
    }
    if (activeSchedule.end) {
      return Math.max(0, Math.floor((activeSchedule.end - Date.now()) / 1000));
    }
    return null;
  };

  const remaining = getRemainingTime();

  return (
    <>
      <audio ref={audioRef} crossOrigin="anonymous" hidden />
      <div className={`absolute -top-24 -left-24 w-64 h-64 rounded-full blur-[100px] transition-all duration-1000 ${isPlaying ? 'bg-cyan-500/20' : 'bg-slate-500/10'}`} />
      
      <div className="flex justify-between items-start mb-6 relative z-10">
        <div className="flex gap-2">
          <button 
            onClick={() => { setShowScheduler(!showScheduler); setShowSettings(false); }} 
            className={`relative p-2.5 rounded-xl transition-all ${showScheduler || activeSchedule ? 'bg-tuner-accent text-tuner-dark shadow-[0_0_15px_rgba(34,211,238,0.4)]' : 'bg-slate-800/50 text-slate-400 hover:text-white'}`}
          >
            <CalendarClock size={20} />
            {activeSchedule && (
              <span className="absolute -top-1 -right-1 w-3 h-3 bg-white rounded-full border-2 border-slate-900 animate-pulse" />
            )}
          </button>
          <button 
            onClick={() => { setShowSettings(!showSettings); setShowScheduler(false); }} 
            className={`p-2.5 rounded-xl transition-all ${showSettings ? 'bg-slate-800 text-tuner-accent' : 'bg-slate-800/50 text-slate-400 hover:text-white'}`}
          >
            <Settings size={20} />
          </button>
        </div>
        <button className="p-2.5 rounded-xl bg-slate-800/50 text-slate-400 hover:text-white">
          <Share2 size={20} />
        </button>
      </div>

      {showSettings && (
        <div className="absolute inset-x-4 top-20 bottom-4 z-40 glass p-6 rounded-2xl animate-in fade-in zoom-in-95 overflow-y-auto custom-scrollbar">
          <div className="flex justify-between mb-6 sticky top-0 bg-transparent backdrop-blur-md pb-2 z-10">
            <h4 className="font-bold text-white flex items-center gap-2">
              <Palette size={18} className="text-tuner-accent" /> Configuración
            </h4>
            <button onClick={() => setShowSettings(false)} className="text-slate-400 hover:text-white">
              <X size={20} />
            </button>
          </div>
          <div className="space-y-6">
            <div>
              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-3">TEMA VISUAL</p>
              <div className="grid grid-cols-2 gap-3">
                <button 
                  onClick={() => onThemeToggle && currentTheme === 'light' && onThemeToggle()} 
                  className={`flex flex-col items-center gap-2 p-3 rounded-xl border transition-all ${currentTheme === 'dark' ? 'bg-slate-800 border-tuner-accent text-tuner-accent' : 'bg-slate-900/50 border-slate-700 text-slate-500'}`}
                >
                  <Moon size={20} /><span className="text-[10px] font-bold">OSCURO</span>
                </button>
                <button 
                  onClick={() => onThemeToggle && currentTheme === 'dark' && onThemeToggle()} 
                  className={`flex flex-col items-center gap-2 p-3 rounded-xl border transition-all ${currentTheme === 'light' ? 'bg-slate-200 border-tuner-accent text-tuner-accent' : 'bg-slate-900/50 border-slate-700 text-slate-500'}`}
                >
                  <Sun size={20} /><span className="text-[10px] font-bold">GRIS CLARO</span>
                </button>
              </div>
            </div>
            <div>
              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-3">CALIDAD (PERSISTENTE)</p>
              <div className="space-y-2">
                {RECORDING_QUALITIES.map(q => (
                  <button 
                    key={q.id} 
                    onClick={() => setRecordingQuality(q.bits)} 
                    className={`w-full py-2 px-4 rounded-lg text-xs font-medium text-left transition-all ${recordingQuality === q.bits ? 'bg-tuner-accent/10 border border-tuner-accent/30 text-tuner-accent' : 'bg-slate-900/50 border-slate-700 text-slate-400'}`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pt-4 border-t border-slate-800 space-y-4">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Acerca de WaveTuner</p>
              <div className="text-[10px] space-y-1.5">
                <div className="flex justify-between"><span className="text-slate-500">Versión:</span><span className="text-white font-bold">versión {APP_VERSION}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Fecha de versión:</span><span className="text-white font-bold">{VERSION_DATE}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Desarrollador:</span><span className="text-white font-bold">Magdiel Mendoza</span></div>
                <div className="flex justify-between"><span className="text-slate-500">AI:</span><span className="text-white font-bold">Gemini (Google)</span></div>
              </div>
              <p className="text-[10px] text-slate-400 leading-relaxed italic border-l-2 border-tuner-accent/30 pl-3">
                WaveTuner es un proyecto colaborativo enfocado en la simplicidad y potencia del streaming FM nativo.
              </p>
            </div>
          </div>
        </div>
      )}

      {showScheduler && (
        <div className="absolute inset-x-4 top-20 z-40 glass p-6 rounded-2xl animate-in fade-in zoom-in-95 max-h-[440px] overflow-y-auto custom-scrollbar">
          <div className="flex justify-between mb-4">
            <h4 className="font-bold text-white flex items-center gap-2">
              <Clock size={18} className="text-tuner-accent" /> Programar
            </h4>
            <button onClick={() => setShowScheduler(false)}><X size={20} /></button>
          </div>
          <div className="space-y-4">
            <div className="flex bg-slate-900/80 p-1 rounded-xl">
              <button 
                onClick={() => setSchedMode('duration')} 
                className={`flex-1 py-2 text-xs font-bold rounded-lg ${schedMode === 'duration' ? 'bg-slate-700 text-white' : 'text-slate-500'}`}
              >
                TEMPORIZADOR
              </button>
              <button 
                onClick={() => setSchedMode('time')} 
                className={`flex-1 py-2 text-xs font-bold rounded-lg ${schedMode === 'time' ? 'bg-slate-700 text-white' : 'text-slate-500'}`}
              >
                HORARIO
              </button>
            </div>
            
            {schedMode === 'duration' ? (
              <div className="space-y-2">
                <label className="text-[10px] text-slate-500 uppercase font-bold">Duración (Minutos)</label>
                <input 
                  type="number" 
                  value={schedDurationInput} 
                  onChange={e => setSchedDurationInput(e.target.value)} 
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2 text-white outline-none focus:border-tuner-accent" 
                />
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[10px] text-slate-500 uppercase font-bold">Radio a Grabar</label>
                  <select 
                    value={schedStationId} 
                    onChange={(e) => setSchedStationId(e.target.value)} 
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2 text-white text-xs"
                  >
                    {allStations && allStations.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div className="flex gap-2">
                  <button 
                    onClick={() => setSchedRecurrence('daily')} 
                    className={`flex-1 py-1.5 text-[10px] font-bold rounded-lg border ${schedRecurrence === 'daily' ? 'bg-tuner-accent/10 border-tuner-accent text-tuner-accent' : 'border-slate-800 text-slate-500'}`}
                  >
                    DIARIO
                  </button>
                  <button 
                    onClick={() => setSchedRecurrence('date')} 
                    className={`flex-1 py-1.5 text-[10px] font-bold rounded-lg border ${schedRecurrence === 'date' ? 'bg-tuner-accent/10 border-tuner-accent text-tuner-accent' : 'border-slate-800 text-slate-500'}`}
                  >
                    FECHA
                  </button>
                </div>
                {schedRecurrence === 'daily' && (
                  <div className="space-y-2">
                    <label className="text-[10px] text-slate-500 uppercase font-bold">Días de la Semana</label>
                    <div className="flex justify-between gap-1">
                      {[0,1,2,3,4,5,6].map(d => (
                        <button 
                          key={d} 
                          onClick={() => toggleDay(d)} 
                          className={`w-8 h-8 rounded-lg text-[10px] font-bold transition-all border ${schedDays.includes(d) ? 'bg-tuner-accent border-tuner-accent text-tuner-dark shadow-lg shadow-tuner-accent/20' : 'bg-slate-950 border-slate-800 text-slate-500'}`}
                        >
                          {DAYS_SHORT[d]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {schedRecurrence === 'date' && (
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-500 uppercase font-bold">Fecha</label>
                    <input 
                      type="date" 
                      value={schedDate} 
                      onChange={e => setSchedDate(e.target.value)} 
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2 text-white [color-scheme:dark] text-xs" 
                    />
                  </div>
                )}
                <div className="flex gap-2">
                  <div className="flex-1 space-y-1">
                    <label className="text-[10px] text-slate-500 uppercase font-bold">Inicio</label>
                    <input 
                      type="time" 
                      value={schedStartTime} 
                      onChange={e => setSchedStartTime(e.target.value)} 
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2 text-white [color-scheme:dark] text-xs" 
                    />
                  </div>
                  <div className="flex-1 space-y-1">
                    <label className="text-[10px] text-slate-500 uppercase font-bold">Fin</label>
                    <input 
                      type="time" 
                      value={schedEndTime} 
                      onChange={e => setSchedEndTime(e.target.value)} 
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2 text-white [color-scheme:dark] text-xs" 
                    />
                  </div>
                </div>
              </div>
            )}
            <button 
              onClick={applySchedule} 
              className="w-full py-3 bg-tuner-accent text-tuner-dark font-black rounded-xl hover:scale-[1.02] transition-transform flex items-center justify-center gap-2"
            >
              <Check size={16} /> ACTIVAR
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col items-center mb-8">
        <div className={`relative w-40 h-40 rounded-full flex items-center justify-center border-4 mb-6 transition-all duration-700 ${isPlaying ? 'border-tuner-accent shadow-[0_0_50px_rgba(34,211,238,0.2)] scale-105' : 'border-slate-800'}`}>
          <Radio className={`w-16 h-16 ${isPlaying ? 'text-tuner-accent' : 'text-slate-700'}`} />
          {isPlaying && <div className="absolute inset-0 rounded-full border border-tuner-accent/30 animate-ping" />}
        </div>
        <Visualizer isPlaying={isPlaying} />
        <h2 className="text-2xl font-black text-white text-center mb-1 truncate w-full px-2">
          {station ? station.name : 'Sintoniza una Radio'}
        </h2>
        <div className="flex flex-col items-center mt-1">
          <div className={`text-[10px] tracking-[0.2em] font-mono font-bold uppercase text-center ${isRecording ? 'text-red-500' : isPlaying ? 'text-tuner-accent' : 'text-slate-600'}`}>
            {activeSchedule && isRecording ? (
              <>GRABANDO PROGRAMACIÓN • {formatDuration(recordingDuration)} {remaining !== null && `• RESTAN ${formatDuration(remaining)}`}</>
            ) : isLoading ? (
              'CONECTANDO...'
            ) : isRecording ? (
              `GRABANDO • ${formatDuration(recordingDuration)}`
            ) : isPlaying ? (
              'AL AIRE'
            ) : (
              'LISTO'
            )}
          </div>
          {activeSchedule && !isRecording && (
            <p className="text-[8px] text-slate-500 uppercase tracking-widest mt-1">Programación activa pendiente</p>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-6 p-4 bg-red-500/10 border border-red-500/20 text-red-400 text-xs rounded-xl flex items-center gap-3">
          <AlertCircle size={16} className="shrink-0" /><span>{error}</span>
        </div>
      )}

      <div className={`space-y-6 transition-opacity ${!station ? 'opacity-30 pointer-events-none' : 'opacity-100'}`}>
        <div className="flex items-center justify-center gap-8">
          <button 
            onClick={togglePlay} 
            className={`w-20 h-20 flex items-center justify-center rounded-3xl transition-all active:scale-90 ${isPlaying ? 'bg-transparent border-2 border-tuner-accent text-tuner-accent' : 'bg-tuner-accent text-tuner-dark shadow-xl shadow-tuner-accent/20'}`}
          >
            {isPlaying ? <Square size={28} fill="currentColor" /> : <Play size={36} fill="currentColor" className="ml-1" />}
          </button>
        </div>
        <div className="flex items-center gap-4 bg-slate-900/50 p-3 rounded-2xl border border-white/5">
          <button 
            onClick={() => setIsMuted(!isMuted)} 
            className="text-slate-500 hover:text-white"
          >
            {isMuted || volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}
          </button>
          <input 
            type="range" 
            min="0" 
            max="1" 
            step="0.01" 
            value={isMuted ? 0 : volume} 
            onChange={(e) => { setVolume(parseFloat(e.target.value)); setIsMuted(false); }} 
            className="w-full" 
          />
        </div>
        <div className="flex gap-3">
          <button 
            onClick={isRecording ? stopRecording : startRecording} 
            className={`flex-1 flex items-center justify-center gap-3 py-4 rounded-2xl font-bold text-sm transition-all ${isRecording ? 'bg-red-500 text-white animate-pulse' : 'bg-slate-800 hover:bg-slate-700 text-white'}`}
          >
            <Mic size={18} />{isRecording ? 'Detener' : 'Grabar Stream'}
          </button>
          {(recordedChunks.length > 0 || recordedSamplesRef.current.length > 0) && !isRecording && (
            <button 
              onClick={() => saveRecording()} 
              className="px-6 rounded-2xl bg-tuner-accent/10 border border-tuner-accent/30 text-tuner-accent hover:bg-tuner-accent/20 font-bold"
            >
              <Download size={20} />
            </button>
          )}
        </div>
      </div>
    </>
  );
};

export default RadioPlayer;