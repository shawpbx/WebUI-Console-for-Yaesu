import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  BookOpen,
  LogOut,
  Power,
  RefreshCw,
  RotateCcw,
  Settings,
  Tablet,
  Timer,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AudioPttDeck } from './components/AudioPttDeck';
import { DspControlDeck } from './components/DspControlDeck';
import { HardwareSetupModal, type SetupModalTab } from './components/HardwareSetupModal';
import { LoginScreen } from './components/LoginScreen';
import { MaestroConsole } from './components/MaestroConsole';
import { MemoryDrawer } from './components/MemoryDrawer';
import { MeterPanel } from './components/MeterPanel';
import { RadioSettingsModal } from './components/RadioSettingsModal';
import { VfoDisplay } from './components/VfoDisplay';
import type { CatLogEntry, MemoryChannel, RadioProfile, RadioState } from './types';
import { WebRigAudioEngine } from './utils/audioEngine';
import { usePttKeybind } from './utils/pttKeybind';

const VIEW_MODE_STORAGE_KEY = 'yaesu_scu_view_mode_v1';

function getInitialMaestroMode(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramMode = params.get('mode')?.toLowerCase();
    if (paramMode === 'maestro' || paramMode === 'touch') return true;
    if (paramMode === 'desktop') return false;
    return window.localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'maestro';
  } catch {
    return false;
  }
}

const AUTO_OFF_PRESETS: Array<{ label: string; minutes: number }> = [
  { label: 'Off', minutes: 0 },
  { label: '15m', minutes: 15 },
  { label: '30m', minutes: 30 },
  { label: '60m', minutes: 60 },
  { label: '120m', minutes: 120 },
];

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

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
  const [memories, setMemories] = useState<MemoryChannel[]>([]);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupTab, setSetupTab] = useState<SetupModalTab>('profiles');
  const [radioGuideOpen, setRadioGuideOpen] = useState(false);
  const [memoryDrawerOpen, setMemoryDrawerOpen] = useState(false);

  const [audioEnabled, setAudioEnabled] = useState(false);
  const [micArmed, setMicArmed] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [vuLevels, setVuLevels] = useState({ rx: 0, tx: 0 });
  const [confirmPowerOff, setConfirmPowerOff] = useState(false);
  const [maestroMode, setMaestroMode] = useState<boolean>(() => getInitialMaestroMode());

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
            setMemories(msg.memories || []);
          } else if (msg.type === 'state') {
            setState(msg.state);
          } else if (msg.type === 'profiles') {
            setProfiles(msg.profiles || []);
          } else if (msg.type === 'memories') {
            setMemories(msg.memories || []);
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
    if (!confirmPowerOff) return;
    const t = setTimeout(() => setConfirmPowerOff(false), 8000);
    return () => clearTimeout(t);
  }, [confirmPowerOff]);

  useEffect(() => {
    if (state && !state.powerOn) {
      setConfirmPowerOff(false);
      if (audioEnabled) {
        audioRef.current?.stop();
        audioRef.current = null;
        setAudioEnabled(false);
        setMicArmed(false);
      }
    }
  }, [state?.powerOn, audioEnabled]);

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

  const handlePttChange = useCallback(
    (active: boolean, mode: 'ptt' | 'mox') => {
      audioRef.current?.setTxActive(active);
      sendAction('setPtt', { active, mode });
    },
    [sendAction]
  );

  const setViewMode = useCallback((nextMaestro: boolean) => {
    setMaestroMode(nextMaestro);
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, nextMaestro ? 'maestro' : 'desktop');
      const url = new URL(window.location.href);
      if (nextMaestro) {
        url.searchParams.set('mode', 'maestro');
      } else {
        url.searchParams.delete('mode');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore history/storage errors
    }
  }, []);

  const pttKeybind = usePttKeybind({
    powerOn: Boolean(token && state?.powerOn),
    txActive: Boolean(state?.txActive),
    moxActive: Boolean(state?.moxActive),
    onPttChange: handlePttChange,
  });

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

  if (maestroMode && state) {
    return (
      <>
        <MaestroConsole
          state={state}
          profiles={profiles}
          memories={memories}
          wsConnected={wsConnected}
          audioEnabled={audioEnabled}
          micArmed={micArmed}
          analyser={audioRef.current?.getAnalyser() ?? null}
          pttKeybind={pttKeybind.config}
          pttCapturingSlot={pttKeybind.capturingSlot}
          pttKeyHeld={pttKeybind.keyHeld}
          onUpdatePttKeybind={pttKeybind.updateConfig}
          onSetPttCapturingSlot={pttKeybind.setCapturingSlot}
          onSelectProfile={handleSelectProfile}
          onAction={sendAction}
          onToggleAudio={handleToggleAudio}
          onArmMic={handleArmMic}
          onPttChange={handlePttChange}
          onOpenMemories={() => setMemoryDrawerOpen(true)}
          onOpenConfig={() => {
            setSetupTab('profiles');
            setSetupOpen(true);
          }}
          onExitMaestro={() => setViewMode(false)}
        />

        <HardwareSetupModal
          open={setupOpen}
          initialTab={setupTab}
          token={token}
          profiles={profiles}
          activeProfileId={state.profileId}
          onClose={() => setSetupOpen(false)}
          onProfilesUpdated={setProfiles}
          onSelectProfile={(id) => {
            handleSelectProfile(id);
            setSetupOpen(false);
          }}
        />

        <RadioSettingsModal
          open={radioGuideOpen}
          activeModel={state.model}
          onClose={() => setRadioGuideOpen(false)}
        />

        <MemoryDrawer
          open={memoryDrawerOpen}
          state={state}
          memories={memories}
          onClose={() => setMemoryDrawerOpen(false)}
          onAction={sendAction}
        />
      </>
    );
  }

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
            onClick={() => setViewMode(true)}
            className="whitespace-nowrap shrink-0 text-sky-400 hover:text-sky-300 font-semibold transition-colors cursor-pointer flex items-center gap-1"
            title="Switch to 1024x600 Touch Console (Maestro Mode)"
          >
            <Tablet className="w-3.5 h-3.5" />
            Maestro 7&quot;
          </button>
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
                FTX-1 / FT-710 / FTDX-3000 Menu Settings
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
                  wsConnected && state.connected && state.powerOn
                    ? 'text-emerald-400'
                    : !state.powerOn
                      ? 'text-slate-400'
                      : 'text-amber-400'
                }`}
              >
                {wsConnected && state.connected ? (
                  <Wifi className="w-3.5 h-3.5" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5" />
                )}
                {!state.powerOn
                  ? 'Radio Off'
                  : wsConnected && state.connected
                    ? 'CAT Linked'
                    : 'Reconnecting'}
              </span>
            </div>
          </div>
        )}

        {/* Station Power & Walk-Away Auto Power-Off Bar */}
        {state && (() => {
          const ftx1Serial = state.model === 'FTX-1' && state.transport === 'serial';
          return (
            <>
              <div className="bg-[#11161F] border border-[#232C3D] rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
                {/* Radio Power Control */}
                <div className="flex flex-wrap items-center gap-2.5">
                  {state.powerOn ? (
                    confirmPowerOff ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmPowerOff(false);
                            sendAction('setRadioPower', { on: false });
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-rose-600 hover:bg-rose-500 border border-rose-400 text-white whitespace-nowrap cursor-pointer"
                        >
                          <Power className="w-3.5 h-3.5" />
                          Confirm Power Off
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmPowerOff(false)}
                          className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#242E40] text-slate-300 whitespace-nowrap cursor-pointer"
                        >
                          Cancel
                        </button>
                        {ftx1Serial && (
                          <span className="text-[11px] font-mono text-amber-300">
                            FTX-1 cannot power back on via USB CAT — front-panel button required
                          </span>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmPowerOff(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#1A1318] hover:bg-rose-950/70 border border-rose-800/70 text-rose-200 whitespace-nowrap cursor-pointer"
                      >
                        <Power className="w-3.5 h-3.5 text-rose-400" />
                        Power Off Radio
                      </button>
                    )
                  ) : ftx1Serial ? (
                    <button
                      type="button"
                      onClick={() => sendAction('reconnect')}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400 text-sky-200 whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-sky-300" />
                      Reconnect CAT
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => sendAction('setRadioPower', { on: true })}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400 text-emerald-200 whitespace-nowrap cursor-pointer"
                    >
                      <Power className="w-3.5 h-3.5 text-emerald-300" />
                      Power On Radio
                    </button>
                  )}

                  {!confirmPowerOff && (
                    <span className="text-xs font-mono text-slate-400">
                      {state.powerOn
                        ? '● Rig Power ON'
                        : state.autoPowerOffTriggered
                          ? '● Powered off by walk-away timer'
                          : ftx1Serial
                            ? '● Rig Power OFF — Press front-panel power button'
                            : '● Rig Power OFF'}
                    </span>
                  )}
                </div>

                {/* Walk-Away Auto Power-Off Timer */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <div
                    className="flex items-center gap-1.5 text-xs text-slate-300 font-medium whitespace-nowrap"
                    title={
                      ftx1Serial
                        ? 'Turns the FTX-1 off via PS0; after inactivity (requires pressing the physical power button to turn back on)'
                        : 'Automatically powers the radio off via PS0; after inactivity'
                    }
                  >
                    <Timer className="w-3.5 h-3.5 text-sky-400" />
                    <span>Auto Power-Off</span>
                  </div>

                  <div className="flex items-center gap-1">
                    {AUTO_OFF_PRESETS.map((preset) => {
                      const active = state.autoPowerOffMinutes === preset.minutes;
                      return (
                        <button
                          key={preset.minutes}
                          type="button"
                          onClick={() => sendAction('setAutoPowerOff', { minutes: preset.minutes })}
                          className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                              : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  {state.powerOn &&
                    state.autoPowerOffMinutes > 0 &&
                    state.autoPowerOffRemainingSec !== null && (
                      <div className="flex items-center gap-2 pl-2 border-l border-[#232C3D]">
                        <span
                          className={`text-xs font-mono tabular-nums font-semibold ${
                            state.autoPowerOffRemainingSec <= 120
                              ? 'text-amber-300'
                              : 'text-sky-300'
                          }`}
                        >
                          {formatCountdown(state.autoPowerOffRemainingSec)}
                        </span>
                        <button
                          type="button"
                          onClick={() => sendAction('resetAutoPowerOff')}
                          title="Reset walk-away power-off countdown"
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#242E40] text-slate-300 whitespace-nowrap cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reset
                        </button>
                      </div>
                    )}
                </div>
              </div>

              {!state.powerOn && (
                <div className="bg-[#11161F] border border-amber-700/60 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <p className="font-semibold text-amber-200">
                      {state.autoPowerOffTriggered
                        ? 'Walk-away auto power-off timer turned the radio off due to inactivity.'
                        : 'Radio has been powered off via CAT (PS0;).'}
                    </p>
                    <p className="text-slate-400 font-mono text-[11px]">
                      {ftx1Serial
                        ? 'Yaesu FTX-1 firmware only supports CAT Power Off (PS0;) — remote power-on over USB CAT is not supported by the radio. Press the physical front-panel power button; the console will auto-detect it, or click Reconnect CAT.'
                        : 'Click Power On to send the Yaesu CAT wake-up sequence (ID; wake -> PS1;).'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!ftx1Serial && (
                      <button
                        type="button"
                        onClick={() => sendAction('setRadioPower', { on: true })}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400 text-emerald-200 whitespace-nowrap cursor-pointer"
                      >
                        <Power className="w-3.5 h-3.5" />
                        Power On
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => sendAction('reconnect')}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#242E40] text-slate-200 whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Reconnect CAT
                    </button>
                  </div>
                </div>
              )}
            </>
          );
        })()}

        {!state ? (
          <div className="bg-[#11161F] border border-[#232C3D] rounded-lg p-12 text-center text-xs font-mono text-slate-400">
            Synchronizing transceiver state over WebSocket...
          </div>
        ) : (
          <>
            {/* Top Full-Width VFO-A / VFO-B Display */}
            <VfoDisplay
              state={state}
              memoryCount={memories.length}
              onAction={sendAction}
              onOpenMemories={() => setMemoryDrawerOpen(true)}
            />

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
                  pttKeybind={pttKeybind.config}
                  pttCapturingSlot={pttKeybind.capturingSlot}
                  pttKeyHeld={pttKeybind.keyHeld}
                  onUpdatePttKeybind={pttKeybind.updateConfig}
                  onSetPttCapturingSlot={pttKeybind.setCapturingSlot}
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

      {state && (
        <MemoryDrawer
          open={memoryDrawerOpen}
          state={state}
          memories={memories}
          onClose={() => setMemoryDrawerOpen(false)}
          onAction={sendAction}
        />
      )}
    </div>
  );
}
