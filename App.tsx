
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GoogleGenAI, Modality, Type, LiveServerMessage } from '@google/genai';
import { Mic, MicOff, CheckCircle2, Heart, Zap, Sparkles, VolumeX, Loader2, Clock, BellRing, TimerReset } from 'lucide-react';
import { ConnectionStatus, Task } from './types';
import { createBlob, decode, decodeAudioData } from './utils/audioUtils';
import { taskService } from './services/taskService';

const MODEL_NAME = 'gemini-2.5-flash-native-audio-preview-12-2025';
const TTS_MODEL = 'gemini-2.5-flash-preview-tts';

const App: React.FC = () => {
  const [status, setStatus] = useState<ConnectionStatus>(ConnectionStatus.DISCONNECTED);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [lastTranscript, setLastTranscript] = useState('');
  const [isMuted, setIsMuted] = useState(false);
  const [isAiSpeakingReminder, setIsAiSpeakingReminder] = useState(false);
  
  const audioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const sessionRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const isMutedRef = useRef(false);

  // Alarm Sound Ref
  const chimeAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    const unsubscribe = taskService.subscribe(setTasks);
    
    // Request notification permission
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission();
    }

    // Initialize chime
    chimeAudioRef.current = new Audio('https://assets.mixkit.co/active_storage/sfx/2568/2568-preview.mp3');

    return () => unsubscribe();
  }, []);

  // Alarm Check Engine
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      tasks.forEach(task => {
        if (task.alarmTime && !task.completed && !task.alarmTriggered && task.alarmTime <= now) {
          triggerAlarm(task);
        }
      });
    }, 2000); 

    return () => clearInterval(interval);
  }, [tasks]);

  const speakReminder = async (taskText: string) => {
    try {
      setIsAiSpeakingReminder(true);
      const apiKey = process.env.API_KEY;
      if (!apiKey) throw new Error("API Key missing");
      const ai = new GoogleGenAI({ apiKey });
      
      const response = await ai.models.generateContent({
        model: TTS_MODEL,
        contents: [{ parts: [{ text: `Say warmly and encouragingly: Hey there! It is time to work on: ${taskText}. You've got this! If you need a few more minutes, just say 'snooze' and I'll remind you soon.` }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Zephyr' },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        if (!outputAudioContextRef.current) {
          outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
        }
        const ctx = outputAudioContextRef.current;
        const audioBuffer = await decodeAudioData(decode(base64Audio), ctx, 24000, 1);
        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);
        
        source.onended = () => {
          setIsAiSpeakingReminder(false);
        };
        
        source.start(0);
      } else {
        setIsAiSpeakingReminder(false);
      }
    } catch (err) {
      console.error("Failed to generate voice reminder:", err);
      setIsAiSpeakingReminder(false);
    }
  };

  const triggerAlarm = (task: Task) => {
    taskService.markAlarmTriggered(task.id);
    
    if (chimeAudioRef.current) {
      chimeAudioRef.current.play().catch(() => {});
    }

    speakReminder(task.text);

    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("Zest Reminder", {
        body: `Time to focus: ${task.text}`,
        icon: "https://cdn-icons-png.flaticon.com/512/3050/3050525.png"
      });
    }

    if ("vibrate" in navigator) {
      navigator.vibrate([200, 100, 200]);
    }
  };

  const stopSession = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.close();
      sessionRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (scriptProcessorRef.current) {
      scriptProcessorRef.current.disconnect();
      scriptProcessorRef.current = null;
    }
    sourcesRef.current.forEach(source => source.stop());
    sourcesRef.current.clear();
    setStatus(ConnectionStatus.DISCONNECTED);
    setLastTranscript('');
    setIsMuted(false);
  }, []);

  const toggleMute = () => {
    setIsMuted(!isMuted);
  };

  const startSession = async () => {
    if (status === ConnectionStatus.CONNECTING) return;
    
    try {
      setStatus(ConnectionStatus.CONNECTING);
      setIsMuted(false);
      
      const apiKey = process.env.API_KEY;
      if (!apiKey) throw new Error("API Key missing");
      const ai = new GoogleGenAI({ apiKey });
      
      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      }
      if (!outputAudioContextRef.current) {
        outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const sessionPromise = ai.live.connect({
        model: MODEL_NAME,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
          },
          systemInstruction: `You are Zest, a supportive voice-only accountability companion.
- Act as a warm, encouraging friend.
- Use 'manageTasks' to add, complete, snooze, or delete tasks.
- You can set reminders/alarms. If user says "remind me in X minutes", use 'alarmTime' in 'manageTasks'.
- If a reminder triggers and the user wants more time, use the 'SNOOZE' action in 'manageTasks'. Default snooze is 5 minutes.
- Always be concise and positive.`,
          tools: [{
            functionDeclarations: [{
              name: 'manageTasks',
              description: 'Modify the task list, set alarms, or snooze reminders.',
              parameters: {
                type: Type.OBJECT,
                properties: {
                  action: { type: Type.STRING, enum: ['ADD', 'COMPLETE', 'DELETE', 'LIST_CLEAR', 'SNOOZE'] },
                  taskText: { type: Type.STRING },
                  taskId: { type: Type.STRING },
                  alarmTime: { type: Type.STRING, description: 'Reminder time (e.g., "in 10 minutes")' },
                  snoozeMinutes: { type: Type.NUMBER, description: 'Number of minutes to snooze (default 5)' }
                },
                required: ['action']
              }
            }]
          }],
          inputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setStatus(ConnectionStatus.CONNECTED);
            const source = audioContextRef.current!.createMediaStreamSource(stream);
            const scriptProcessor = audioContextRef.current!.createScriptProcessor(4096, 1, 1);
            scriptProcessorRef.current = scriptProcessor;

            scriptProcessor.onaudioprocess = (e) => {
              if (isMutedRef.current) return;
              const inputData = e.inputBuffer.getChannelData(0);
              const pcmBlob = createBlob(inputData);
              sessionPromise.then(session => {
                session.sendRealtimeInput({ media: pcmBlob });
              });
            };

            source.connect(scriptProcessor);
            scriptProcessor.connect(audioContextRef.current!.destination);
          },
          onmessage: async (message: LiveServerMessage) => {
            const base64Audio = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (base64Audio && outputAudioContextRef.current) {
              const ctx = outputAudioContextRef.current;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
              const audioBuffer = await decodeAudioData(decode(base64Audio), ctx, 24000, 1);
              const source = ctx.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(ctx.destination);
              source.addEventListener('ended', () => sourcesRef.current.delete(source));
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += audioBuffer.duration;
              sourcesRef.current.add(source);
            }

            if (message.toolCall) {
              for (const fc of message.toolCall.functionCalls) {
                if (fc.name === 'manageTasks') {
                  const result = taskService.handleAction(fc.args as any);
                  sessionPromise.then(session => {
                    session.sendToolResponse({
                      functionResponses: { id: fc.id, name: fc.name, response: { result } }
                    });
                  });
                }
              }
            }

            if (message.serverContent?.interrupted) {
              sourcesRef.current.forEach(s => s.stop());
              sourcesRef.current.clear();
              nextStartTimeRef.current = 0;
            }

            if (message.serverContent?.inputTranscription) {
              setLastTranscript(`You: ${message.serverContent?.inputTranscription?.text}`);
            }
          },
          onerror: (e) => {
            setStatus(ConnectionStatus.ERROR);
            stopSession();
          },
          onclose: () => {
            setStatus(ConnectionStatus.DISCONNECTED);
          }
        }
      });

      sessionRef.current = await sessionPromise;
    } catch (err) {
      console.error("Connection failed:", err);
      setStatus(ConnectionStatus.ERROR);
    }
  };

  const handleMainAction = () => {
    if (status === ConnectionStatus.DISCONNECTED || status === ConnectionStatus.ERROR) {
      startSession();
    } else if (status === ConnectionStatus.CONNECTED) {
      toggleMute();
    }
  };

  const handleSnooze = (taskId: string) => {
    taskService.handleAction({ action: 'SNOOZE', taskId, snoozeMinutes: 5 });
  };

  return (
    <div className="h-screen w-full flex flex-col items-center justify-between p-6 pt-[max(24px,env(safe-area-inset-top))] pb-[max(24px,env(safe-area-inset-bottom))] bg-[#05050a] overflow-hidden">
      
      <header className="w-full flex justify-between items-center mb-6 px-2">
        <div className="flex items-center gap-3">
          <div className="bg-indigo-500/10 p-2 rounded-xl border border-indigo-500/20">
            <Heart className="text-indigo-400" size={20} fill="currentColor" fillOpacity={0.2} />
          </div>
          <h1 className="text-lg font-extrabold tracking-tight bg-gradient-to-r from-indigo-300 via-violet-300 to-indigo-300 bg-clip-text text-transparent">
            Zest
          </h1>
        </div>
        <div className="flex items-center gap-2 px-3 py-1 bg-zinc-900/50 rounded-full border border-zinc-800">
          <div className={`w-1.5 h-1.5 rounded-full ${
            (status === ConnectionStatus.CONNECTED || isAiSpeakingReminder) ? 'bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.8)]' : 
            status === ConnectionStatus.CONNECTING ? 'bg-amber-500 animate-pulse' : 'bg-zinc-700'
          }`} />
          <span className="text-[9px] text-zinc-400 uppercase tracking-widest font-black">
            {isAiSpeakingReminder ? 'Reminder' : status}
          </span>
        </div>
      </header>

      <main className="flex-1 w-full flex flex-col items-center justify-center min-h-0">
        <div className="relative mb-6 flex items-center justify-center">
          <div className={`absolute w-72 h-72 rounded-full blur-[60px] orb-animation transition-all duration-1000 ${
            (status === ConnectionStatus.CONNECTED || isAiSpeakingReminder)
              ? (isMuted && !isAiSpeakingReminder ? 'bg-indigo-900/10 opacity-40' : 'bg-indigo-500/30 opacity-100 shadow-[0_0_100px_rgba(99,102,241,0.2)]') 
              : 'bg-zinc-800/20 opacity-0'
          }`} />
          
          <button 
            onClick={handleMainAction}
            disabled={status === ConnectionStatus.CONNECTING}
            className={`relative w-40 h-40 rounded-full border-[1.5px] flex flex-col items-center justify-center transition-all duration-500 shadow-2xl overflow-hidden ${
              status === ConnectionStatus.CONNECTED || isAiSpeakingReminder
                ? (isMuted && !isAiSpeakingReminder
                    ? 'border-zinc-700 bg-zinc-900/80 cursor-pointer scale-95' 
                    : 'border-indigo-400 bg-indigo-950/40 scale-105 shadow-[0_0_50px_rgba(99,102,241,0.2)] backdrop-blur-md cursor-pointer'
                  ) 
                : 'border-zinc-800 bg-zinc-900/50 scale-100 cursor-pointer'
            }`}
          >
            {status === ConnectionStatus.CONNECTING ? (
              <Loader2 className="text-indigo-400 w-10 h-10 animate-spin" />
            ) : status === ConnectionStatus.CONNECTED || isAiSpeakingReminder ? (
              <>
                {isMuted && !isAiSpeakingReminder ? (
                  <>
                    <MicOff className="text-zinc-500 w-10 h-10 mb-1" />
                    <span className="text-[9px] text-zinc-600 uppercase tracking-[0.2em] font-black">Paused</span>
                  </>
                ) : (
                  <>
                    <div className="absolute inset-0 bg-indigo-500/5 animate-pulse" />
                    {isAiSpeakingReminder ? (
                      <BellRing className="text-indigo-300 w-12 h-12 animate-bounce" />
                    ) : (
                      <Sparkles className="text-indigo-300 w-12 h-12 animate-pulse" />
                    )}
                    <span className="text-[9px] text-indigo-400 uppercase tracking-[0.2em] font-black mt-1 animate-pulse">
                      {isAiSpeakingReminder ? 'Reminder' : 'Listening'}
                    </span>
                  </>
                )}
              </>
            ) : (
              <>
                <Mic className="text-indigo-400 w-12 h-12 mb-1" />
                <span className="text-[10px] text-zinc-400 uppercase tracking-[0.2em] font-black">Tap to Talk</span>
              </>
            )}
          </button>
        </div>

        <div className="w-full bg-zinc-900/30 backdrop-blur-3xl rounded-[32px] p-6 border border-zinc-800/50 shadow-2xl flex flex-col min-h-0 flex-1 max-h-[450px]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-zinc-500 text-[9px] font-black uppercase tracking-[0.3em] flex items-center gap-2">
              <div className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
              Focus List
            </h2>
            <div className="flex gap-1.5">
               <span className="text-[8px] text-indigo-400/80 bg-indigo-500/10 px-2 py-0.5 rounded-full border border-indigo-500/20 font-black">
                 {tasks.length} Total
               </span>
            </div>
          </div>
          
          <div className="flex-1 space-y-2.5 overflow-y-auto pr-1 custom-scrollbar">
            {tasks.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-zinc-600 py-10 text-center">
                <p className="text-xs font-semibold text-zinc-500">Your list is clear.</p>
                <p className="text-[10px] text-zinc-700 mt-1">Tell Zest what's on your mind.</p>
              </div>
            ) : (
              tasks.sort((a,b) => b.createdAt - a.createdAt).map(task => (
                <div key={task.id} className={`flex items-center justify-between p-3.5 rounded-2xl border transition-all ${
                  task.completed 
                    ? 'bg-zinc-900/10 border-transparent opacity-40' 
                    : (task.alarmTriggered ? 'bg-indigo-500/10 border-indigo-500/50 shadow-[0_0_15px_rgba(99,102,241,0.2)] animate-pulse' : 'bg-zinc-800/20 border-zinc-800 shadow-sm')
                }`}>
                  <div className="flex items-center gap-3">
                    <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                      task.completed ? 'bg-emerald-500/20 border-emerald-500/50' : 'border-zinc-700'
                    }`}>
                      {task.completed && <CheckCircle2 className="text-emerald-400" size={10} />}
                    </div>
                    <div className="flex flex-col flex-1">
                      <span className={`text-xs font-medium ${task.completed ? 'line-through text-zinc-600' : 'text-zinc-200'}`}>
                        {task.text}
                      </span>
                      {task.alarmTime && !task.completed && (
                        <span className={`text-[8px] flex items-center gap-1 mt-0.5 ${task.alarmTriggered ? 'text-indigo-400 font-bold' : 'text-zinc-500'}`}>
                          {task.alarmTriggered ? <BellRing size={8} className="animate-bounce" /> : <Clock size={8} />}
                          {new Date(task.alarmTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                    {task.alarmTriggered && !task.completed && (
                      <button 
                        onClick={() => handleSnooze(task.id)}
                        className="p-2 bg-indigo-500/20 text-indigo-400 rounded-lg hover:bg-indigo-500/30 transition-colors"
                        title="Snooze 5m"
                      >
                        <TimerReset size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-zinc-800/50">
             <div className="bg-black/40 rounded-xl px-4 py-3 min-h-[44px] flex items-center justify-center border border-zinc-800/30">
                <p className="text-[10px] text-center text-zinc-500 font-bold leading-relaxed italic">
                  {isAiSpeakingReminder 
                    ? 'Zest is reminding you...' 
                    : (status === ConnectionStatus.CONNECTED 
                        ? (isMuted ? 'Voice paused. Tap orb to speak.' : (lastTranscript || 'Listening...'))
                        : 'Voice Companion')}
                </p>
             </div>
          </div>
        </div>
      </main>

      <footer className="w-full mt-6 px-2">
        {status === ConnectionStatus.CONNECTED ? (
          <div className="flex gap-3 w-full justify-center">
            <button
              onClick={toggleMute}
              className={`flex-1 flex items-center justify-center gap-2 px-6 py-4 rounded-full font-black text-[10px] uppercase tracking-widest shadow-xl transition-all ${
                isMuted 
                  ? 'bg-indigo-600 text-white' 
                  : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
              }`}
            >
              {isMuted ? 'Speak' : 'Mute'}
            </button>
            <button
              onClick={stopSession}
              className="px-6 py-4 bg-zinc-950 text-zinc-600 border border-zinc-900 rounded-full font-black text-[10px] uppercase tracking-widest transition-all"
            >
              End
            </button>
          </div>
        ) : (
          <button
            onClick={startSession}
            disabled={status === ConnectionStatus.CONNECTING}
            className="w-full flex items-center justify-center gap-3 py-5 rounded-full font-black uppercase tracking-[0.2em] text-xs shadow-2xl bg-indigo-600 text-white disabled:bg-zinc-900 disabled:text-zinc-700"
          >
            {status === ConnectionStatus.CONNECTING ? 'Connecting...' : 'Connect to Start'}
          </button>
        )}
      </footer>
    </div>
  );
};

export default App;
