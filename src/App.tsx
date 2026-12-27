import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, BookOpen, LogOut, RefreshCw, Settings, Wifi, WifiOff } from 'lucide-react';
import { AudioPttDeck } from './components/AudioPttDeck';
import { DspControlDeck } from './components/DspControlDeck';
import { HardwareSetupModal, type SetupModalTab } from './components/HardwareSetupModal';
import { LoginScreen } from './components/LoginScreen';
import { MeterPanel } from './components/MeterPanel';
import { RadioSettingsModal } from './components/RadioSettingsModal';
import { VfoDisplay } from './components/VfoDisplay';
import type { CatLogEntry, RadioProfile, RadioState } from './types';
import { WebRigAudioEngine } from './utils/audioEngine';

export default function App() {
  const [authLoaded, setAuthLoaded] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [tokenAuthEnabled, setTokenAuthEnabled] = useState(false);
  const [token, setToken] = useState<string | null>(null);

  const [wsConnected, setWsConnected] = useState(false);
  const [wsRttMs, setWsRttMs] = useState<number | null>(null);
  const [profiles, setProfiles] = useState<RadioProfile[]>([]);
  const [state, setState] = useState<RadioState | null>(null);
  const [catLog, setCatLog] = useState<CatLogEntry[]>([]);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupTab, setSetupTab] = useState<SetupModalTab>('profiles');
  const [radioGuideOpen, setRadioGuideOpen] = useState(false);

  const [audioEnabled, setAudioEnabled] = useState(false);
  const [micArmed, setMicArmed] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [vuLevels, setVuLevels] = useState({ rx: 0, tx: 0 });

  const wsRef = useRef<WebSocket | null>(null);
  const audioRef = useRef<WebRigAudioEngine | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data) => {
        setSetupRequired(Boolean(data.setupRequired));
        setTokenAuthEnabled(Boolean(data.tokenAuthEnabled));
      })
      .catch(() => {})
      .finally(() => setAuthLoaded(true));
  }, []);

  const sendWsJson = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const sendAction = useCallback(
    (action: string, payload: Record<string, unknown> = {}) => {
      sendWsJson({ type: 'action', action, payload });
    },
    [sendWsJson]
  );

  // WebSocket lifecycle + 450ms heartbeat ping for 1500ms PTT dead-man's switch
  useEffect(() => {
    if (!token) return;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', token }));
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          audioRef.current?.handleIncomingPacket(event.data);
          return;
        }
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'init') {
            setWsConnected(true);
            setState(msg.state);
            setProfiles(msg.profiles || []);
            setCatLog(msg.catLog || []);
          } else if (msg.type === 'state') {
            setState(msg.state);
          } else if (msg.type === 'profiles') {
            setProfiles(msg.profiles || []);
          } else if (msg.type === 'cat-log' && msg.entry) {
            setCatLog((prev) => [...prev.slice(-79), msg.entry]);
          } else if (msg.type === 'pong' && typeof msg.ts === 'number') {
            setWsRttMs(Math.max(1, Date.now() - msg.ts));
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = (ev) => {
        setWsConnected(false);
        wsRef.current = null;
        if (ev.code === 4003) {
          setToken(null);
          return;
        }
        if (!disposed) {
          reconnectTimerRef.current = setTimeout(connect, 1200);
        }
      };
    };

    connect();

    const heartbeatInterval = setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      }
    }, 450);

    return () => {
      disposed = true;
      clearInterval(heartbeatInterval);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [token]);

  // Sync RX/TX audio gain + VU levels loop
  useEffect(() => {
    if (!audioEnabled || !audioRef.current) return;
    if (state) {
      audioRef.current.setRxGain(state.rxAudioGain);
      audioRef.current.setTxGain(state.txAudioGain);
      audioRef.current.setTxActive(state.txActive);
    }
  }, [audioEnabled, state?.rxAudioGain, state?.txAudioGain, state?.txActive]);

  useEffect(() => {
    if (!audioEnabled) {
      setVuLevels({ rx: 0, tx: 0 });
      return;
    }
    const id = setInterval(() => {
      if (audioRef.current) {
        setVuLevels(audioRef.current.getLevels());
      }
    }, 60);
    return () => clearInterval(id);
  }, [audioEnabled]);

  useEffect(() => {
    return () => {
      audioRef.current?.stop();
    };
  }, []);

  const handleToggleAudio = async () => {
    if (audioEnabled) {
      audioRef.current?.stop();
      audioRef.current = null;
      setAudioEnabled(false);
      setMicArmed(false);
      sendWsJson({ type: 'audio-subscribe', enabled: false });
      return;
    }

    const engine = new WebRigAudioEngine();
    await engine.start(state?.sampleRate || 16000, (packet) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(packet);
      }
    });
    if (state) {
      engine.setRxGain(state.rxAudioGain);
      engine.setTxGain(state.txAudioGain);
      engine.setTxActive(state.txActive);
    }
    audioRef.current = engine;
    setAudioEnabled(true);
    setMicError(null);
    sendWsJson({ type: 'audio-subscribe', enabled: true });
  };

  const handleArmMic = async () => {
    if (!audioRef.current) return;
    const res = await audioRef.current.enableMic();
    if (res.ok) {
      setMicArmed(true);
      setMicError(null);
    } else {
      setMicError(res.error || 'Could not access microphone');
    }
  };

  const handlePttChange = (active: boolean, mode: 'ptt' | 'mox') => {
    audioRef.current?.setTxActive(active);
    sendAction('setPtt', { active, mode });
  };

  const handleSelectProfile = async (profileId: string) => {
    if (!token || profileId === state?.profileId) return;
    // Stop audio cleanly on client before switching exclusive transceiver stream
    if (audioEnabled) {
      audioRef.current?.stop();
      audioRef.current = null;
      setAudioEnabled(false);
      setMicArmed(false);
      sendWsJson({ type: 'audio-subscribe', enabled: false });
    }
    await fetch('/api/radio/select', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ profileId }),
    });
  };

  const handleSignOut = () => {
    audioRef.current?.stop();
    audioRef.current = null;
    setAudioEnabled(false);
    setMicArmed(false);
    wsRef.current?.close();
    setToken(null);
    setState(null);
  };

  if (!authLoaded) {
    return (
      <div className="min-h-screen bg-[#0A0D12] flex items-center justify-center text-xs font-mono text-slate-400">
        Connecting to station server...
      </div>
    );
  }

  if (!token) {
    return (
      <LoginScreen
        setupRequired={setupRequired}
        tokenAuthEnabled={tokenAuthEnabled}
        onAuthenticated={(tok) => {
          setSetupRequired(false);
          setToken(tok);
        }}
      />
    );
  }

  const activeProfile = profiles.find((p) => p.id === state?.profileId);

  return (
    <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex flex-col">
      {/* Three-Zone Top Bar */}
      <header className="border-b border-[#1E2736] bg-[#0D1118] px-5 py-3 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <span className="text-sm sm:text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          Yaesu SCU-Web
        </span>

        {/* Zone 2: Clean Single-Line Navigation / Radio Switcher */}
        <nav className="flex items-center gap-5 text-xs font-medium text-slate-300 overflow-x-auto">
          {profiles.map((p) => {
            const isActive = p.id === state?.profileId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectProfile(p.id)}
                className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                  isActive
                    ? 'border-sky-400 text-sky-300 font-semibold'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {p.model}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setSetupTab('hardware');
              setSetupOpen(true);
            }}
            className="whitespace-nowrap shrink-0 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
          >
            Hardware &amp; Pi Setup
          </button>
          <button
            type="button"
            onClick={() => {
              setSetupTab('update');
              setSetupOpen(true);
            }}
            className="whitespace-nowrap shrink-0 text-slate-400 hover:text-sky-300 transition-colors cursor-pointer flex items-center gap-1"
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            Update
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="whitespace-nowrap shrink-0 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer flex items-center gap-1"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => {
              setSetupTab('profiles');
              setSetupOpen(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded bg-[#161E2B] hover:bg-[#1F2A3C] border border-[#2B374C] text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-sky-400" />
            Configure
          </button>
        </div>
      </header>

      {/* Main Transceiver Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* Quiet Unboxed Telemetry Strip */}
        {state && (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 text-xs font-mono text-slate-400 px-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-200 font-semibold">
                {activeProfile?.name || state.model}
              </span>
              <span aria-hidden="true">·</span>
              <span>ID {state.radioId}</span>
              <span aria-hidden="true">·</span>
              <span>FW {state.firmwareVersion}</span>
              <span aria-hidden="true">·</span>
              <span>
                {state.transport === 'serial'
                  ? `USB CAT ${activeProfile?.baudRate || 38400} bps`
                  : 'Virtual Bench Transceiver'}
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setRadioGuideOpen(true)}
                className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 underline-offset-2 hover:underline cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" />
                FTX-1 / FT-710 Menu Settings
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {state.lastError && (
                <>
                  <span className="text-rose-400">{state.lastError}</span>
                  <button
                    type="button"
                    onClick={() => sendAction('reconnect')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#161E2B] hover:bg-[#1F2A3C] border border-[#2B374C] text-sky-300 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Reconnect CAT
                  </button>
                </>
              )}
              <span
                className={`flex items-center gap-1.5 ${
                  wsConnected && state.connected ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {wsConnected && state.connected ? (
                  <Wifi className="w-3.5 h-3.5" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5" />
                )}
                {wsConnected && state.connected ? 'CAT Linked' : 'Reconnecting'}
              </span>
            </div>
          </div>
        )}

        {!state ? (
          <div className="bg-[#11161F] border border-[#232C3D] rounded-lg p-12 text-center text-xs font-mono text-slate-400">
            Synchronizing transceiver state over WebSocket...
          </div>
        ) : (
          <>
            {/* Top Full-Width VFO-A / VFO-B Display */}
            <VfoDisplay state={state} onAction={sendAction} />

            {/* Real-Time S-Meter, PO, SWR, ALC & AF-FFT Scope */}
            <MeterPanel state={state} analyser={audioRef.current?.getAnalyser() ?? null} />

            {/* Lower Split Console: DSP Controls + Audio/PTT Deck */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div className="lg:col-span-8">
                <DspControlDeck state={state} onAction={sendAction} />
              </div>
              <div className="lg:col-span-4">
                <AudioPttDeck
                  state={state}
                  audioEnabled={audioEnabled}
                  micArmed={micArmed}
                  micError={micError}
                  rxLevel={vuLevels.rx}
                  txLevel={vuLevels.tx}
                  wsRttMs={wsRttMs}
                  catLog={catLog}
                  onToggleAudio={handleToggleAudio}
                  onArmMic={handleArmMic}
                  onPttChange={handlePttChange}
                  onAction={sendAction}
                />
              </div>
            </div>
          </>
        )}
      </main>

      <HardwareSetupModal
        open={setupOpen}
        initialTab={setupTab}
        token={token}
        profiles={profiles}
        activeProfileId={state?.profileId || ''}
        onClose={() => setSetupOpen(false)}
        onProfilesUpdated={setProfiles}
        onSelectProfile={(id) => {
          handleSelectProfile(id);
          setSetupOpen(false);
        }}
      />

      <RadioSettingsModal
        open={radioGuideOpen}
        activeModel={state?.model || 'FTX-1'}
        onClose={() => setRadioGuideOpen(false)}
      />
    </div>
  );
}
