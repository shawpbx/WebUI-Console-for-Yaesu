import React, { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Keyboard,
  Mic,
  MicOff,
  RadioTower,
  Send,
  ShieldAlert,
  Terminal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CatLogEntry, RadioState } from '../types';
import { PTT_KEY_PRESETS, type PttKeybindConfig } from '../utils/pttKeybind';

const TX_TOT_PRESETS: Array<{ label: string; seconds: number }> = [
  { label: 'Off', seconds: 0 },
  { label: '1m', seconds: 60 },
  { label: '2m', seconds: 120 },
  { label: '3m', seconds: 180 },
  { label: '5m', seconds: 300 },
  { label: '10m', seconds: 600 },
];

function formatDuration(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface AudioPttDeckProps {
  state: RadioState;
  audioEnabled: boolean;
  micArmed: boolean;
  micError: string | null;
  rxLevel: number;
  txLevel: number;
  wsRttMs: number | null;
  catLog: CatLogEntry[];
  pttKeybind: PttKeybindConfig;
  pttCapturingSlot: 'ptt' | 'mox' | null;
  pttKeyHeld: boolean;
  onUpdatePttKeybind: (patch: Partial<PttKeybindConfig>) => void;
  onSetPttCapturingSlot: (slot: 'ptt' | 'mox' | null) => void;
  onToggleAudio: () => void;
  onArmMic: () => void;
  onPttChange: (active: boolean, mode: 'ptt' | 'mox') => void;
  onAction: (action: string, payload?: Record<string, unknown>) => void;
}

export const AudioPttDeck: React.FC<AudioPttDeckProps> = ({
  state,
  audioEnabled,
  micArmed,
  micError,
  rxLevel,
  txLevel,
  wsRttMs,
  catLog,
  pttKeybind,
  pttCapturingSlot,
  pttKeyHeld,
  onUpdatePttKeybind,
  onSetPttCapturingSlot,
  onToggleAudio,
  onArmMic,
  onPttChange,
  onAction,
}) => {
  const [showCatTerminal, setShowCatTerminal] = useState(false);
  const [showQx18Config, setShowQx18Config] = useState(false);
  const [rawCatInput, setRawCatInput] = useState('');

  const handleRawCatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = rawCatInput.trim();
    if (!trimmed) return;
    const normalized = trimmed.endsWith(';') ? trimmed : `${trimmed};`;
    onAction('rawCat', { command: normalized });
    setRawCatInput('');
  };

  const totEnabled = state.txTimeoutSec > 0;
  const totRemainingSec = totEnabled
    ? Math.max(0, state.txTimeoutSec - state.txElapsedSec)
    : null;
  const totProgressPct = totEnabled
    ? Math.min(100, (state.txElapsedSec / state.txTimeoutSec) * 100)
    : 0;
  const totWarning = state.txActive && totRemainingSec !== null && totRemainingSec <= 15;

  return (
    <aside className="space-y-4">
      {/* PTT, Dead-Man's Switch & Transmit Time-Out Timer Card */}
      <section className="bg-[#11161F] border border-[#232C3D] rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-300 tracking-wide">
            Transmit Control (PTT / MOX)
          </h2>
          <span
            className={`text-xs font-mono font-semibold ${
              !state.powerOn
                ? 'text-slate-500'
                : state.txActive
                  ? 'text-rose-400'
                  : 'text-emerald-400'
            }`}
          >
            {!state.powerOn
              ? '● POWER OFF'
              : state.txActive
                ? '● ON AIR (TX)'
                : '● STANDBY (RX)'}
          </span>
        </div>

        {state.pttWatchdogTripped && (
          <div className="flex items-start justify-between gap-2 bg-rose-950/60 border border-rose-700/70 rounded p-3 text-xs text-rose-200">
            <div className="flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>
                Dead-man&apos;s switch unkeyed transmitter after heartbeat timeout (&gt;1.5 s).
              </span>
            </div>
            <button
              type="button"
              onClick={() => onAction('clearWatchdog')}
              className="text-rose-300 hover:text-white underline shrink-0 cursor-pointer"
            >
              Clear
            </button>
          </div>
        )}

        {state.txTimeoutTripped && (
          <div className="flex items-start justify-between gap-2 bg-amber-950/60 border border-amber-700/70 rounded p-3 text-xs text-amber-200">
            <div className="flex items-start gap-2">
              <Clock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Transmit Time-Out Timer unkeyed transmitter after {formatDuration(state.txTimeoutSec)}.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onAction('clearTxTimeout')}
              className="text-amber-300 hover:text-white underline shrink-0 cursor-pointer"
            >
              Clear
            </button>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={!state.powerOn}
            onPointerDown={(e) => {
              if (!state.powerOn) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              onPttChange(true, 'ptt');
            }}
            onPointerUp={() => onPttChange(false, 'ptt')}
            onPointerCancel={() => onPttChange(false, 'ptt')}
            className={`col-span-2 py-4 px-4 rounded font-semibold text-sm flex items-center justify-center gap-2 border transition-colors select-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              state.txActive && !state.moxActive
                ? 'bg-rose-600 border-rose-400 text-white'
                : 'bg-[#1A1318] hover:bg-rose-950/70 border-rose-800/70 text-rose-200'
            }`}
          >
            <RadioTower className="w-4 h-4" />
            {state.txActive && !state.moxActive ? 'TRANSMITTING' : 'HOLD TO PTT'}
          </button>

          <button
            type="button"
            disabled={!state.powerOn}
            onClick={() => onPttChange(!state.moxActive, 'mox')}
            className={`py-4 px-3 rounded font-mono font-semibold text-xs border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              state.moxActive
                ? 'bg-rose-600 border-rose-400 text-white'
                : 'bg-[#161C27] hover:bg-[#1E2736] border-[#263247] text-slate-200'
            }`}
          >
            MOX {state.moxActive ? 'ON' : 'OFF'}
          </button>
        </div>

        {/* Transmit Time-Out Timer (TOT) */}
        <div className="pt-3 border-t border-[#1D2534] space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-slate-300 font-medium">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              TX Time-Out Timer (TOT)
            </span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                totWarning
                  ? 'text-rose-400'
                  : state.txActive
                    ? 'text-amber-300'
                    : 'text-slate-400'
              }`}
            >
              {state.txActive
                ? totEnabled
                  ? `${formatDuration(state.txElapsedSec)} / ${formatDuration(state.txTimeoutSec)}`
                  : `${formatDuration(state.txElapsedSec)} (No Limit)`
                : totEnabled
                  ? formatDuration(state.txTimeoutSec)
                  : 'OFF'}
            </span>
          </div>

          {totEnabled && (
            <div className="h-1.5 bg-[#0A0E15] rounded overflow-hidden">
              <div
                className={`h-full transition-all duration-150 ${
                  totWarning ? 'bg-rose-500' : state.txActive ? 'bg-amber-400' : 'bg-slate-700'
                }`}
                style={{ width: `${state.txActive ? totProgressPct : 0}%` }}
              />
            </div>
          )}

          <div className="grid grid-cols-6 gap-1">
            {TX_TOT_PRESETS.map((preset) => {
              const active = state.txTimeoutSec === preset.seconds;
              return (
                <button
                  key={preset.seconds}
                  type="button"
                  onClick={() => onAction('setTxTimeout', { seconds: preset.seconds })}
                  className={`py-1 text-[11px] font-mono font-semibold rounded border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                      : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* QX-18 USB Speaker-Mic / HID Physical PTT Keybind */}
        <div className="pt-3 border-t border-[#1D2534] space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                if (showQx18Config) onSetPttCapturingSlot(null);
                setShowQx18Config((prev) => !prev);
              }}
              className="flex items-center gap-1.5 text-slate-300 hover:text-sky-300 font-medium transition-colors cursor-pointer"
            >
              <Keyboard className="w-3.5 h-3.5 text-sky-400" />
              <span>QX-18 / HID PTT Keybind</span>
            </button>
            <div className="flex items-center gap-2 font-mono">
              <span
                className={`text-[11px] font-semibold ${
                  pttKeyHeld
                    ? 'text-rose-400'
                    : pttKeybind.enabled
                      ? 'text-sky-300'
                      : 'text-slate-500'
                }`}
              >
                {pttKeyHeld
                  ? `● TX (${pttKeybind.pttLabel})`
                  : pttKeybind.enabled
                    ? `${pttKeybind.pttLabel}${pttKeybind.moxCode ? ` · ${pttKeybind.moxLabel}` : ''}`
                    : 'OFF'}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (showQx18Config) onSetPttCapturingSlot(null);
                  setShowQx18Config((prev) => !prev);
                }}
                className="text-[11px] text-slate-400 hover:text-slate-200 underline cursor-pointer"
              >
                {showQx18Config ? 'Hide' : 'Bind'}
              </button>
            </div>
          </div>

          {showQx18Config && (
            <div className="bg-[#0B0F17] border border-[#1E2736] rounded p-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onUpdatePttKeybind({ enabled: !pttKeybind.enabled })}
                  className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded border cursor-pointer ${
                    pttKeybind.enabled
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                      : 'bg-[#161C27] border-[#242E40] text-slate-400'
                  }`}
                >
                  {pttKeybind.enabled ? 'HID PTT Enabled' : 'HID PTT Disabled'}
                </button>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => onUpdatePttKeybind({ mode: 'momentary' })}
                    className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border cursor-pointer ${
                      pttKeybind.mode === 'momentary'
                        ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                        : 'bg-[#161C27] border-[#242E40] text-slate-400'
                    }`}
                  >
                    Hold
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdatePttKeybind({ mode: 'toggle' })}
                    className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border cursor-pointer ${
                      pttKeybind.mode === 'toggle'
                        ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                        : 'bg-[#161C27] border-[#242E40] text-slate-400'
                    }`}
                  >
                    Toggle
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onSetPttCapturingSlot(pttCapturingSlot === 'ptt' ? null : 'ptt')
                  }
                  className={`py-1.5 px-2 text-[11px] font-mono font-semibold rounded border transition-colors cursor-pointer ${
                    pttCapturingSlot === 'ptt'
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-[#161C27] hover:bg-[#1E2736] border-[#263247] text-slate-200'
                  }`}
                >
                  {pttCapturingSlot === 'ptt'
                    ? 'Press QX-18 PTT1...'
                    : `PTT1: ${pttKeybind.pttLabel}`}
                </button>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onSetPttCapturingSlot(pttCapturingSlot === 'mox' ? null : 'mox')
                    }
                    className={`flex-1 py-1.5 px-2 text-[11px] font-mono font-semibold rounded border transition-colors cursor-pointer ${
                      pttCapturingSlot === 'mox'
                        ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                        : 'bg-[#161C27] hover:bg-[#1E2736] border-[#263247] text-slate-300'
                    }`}
                  >
                    {pttCapturingSlot === 'mox'
                      ? 'Press PTT2...'
                      : `PTT2: ${pttKeybind.moxLabel}`}
                  </button>
                  {pttKeybind.moxCode && (
                    <button
                      type="button"
                      onClick={() => onUpdatePttKeybind({ moxCode: '', moxLabel: 'None' })}
                      className="px-2 py-1.5 text-[11px] font-mono rounded bg-[#161C27] hover:bg-rose-950/50 border border-[#263247] text-slate-400 hover:text-rose-300 cursor-pointer"
                      title="Clear secondary PTT2 / MOX key"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1">
                {PTT_KEY_PRESETS.map((preset) => {
                  const active = pttKeybind.pttCode === preset.code;
                  return (
                    <button
                      key={preset.code}
                      type="button"
                      onClick={() => {
                        onSetPttCapturingSlot(null);
                        onUpdatePttKeybind({
                          pttCode: preset.code,
                          pttLabel: preset.label,
                          enabled: true,
                        });
                      }}
                      title={preset.hint}
                      className={`py-1 px-1.5 text-[10px] font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                          : 'bg-[#131924] hover:bg-[#1C2535] border-[#222C3E] text-slate-300'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-400 leading-snug">
                Click PTT1, then squeeze your QX-18 USB mic button (or foot switch) to bind automatically. Unkeys immediately if window focus is lost.
              </p>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between text-xs font-mono text-slate-400 pt-2 border-t border-[#1D2534]">
          <span>Dead-Man Guard: 1500 ms</span>
          <span className="tabular-nums">
            RTT {wsRttMs !== null ? `${wsRttMs} ms` : '—'}
          </span>
        </div>
      </section>

      {/* Low-Latency Bidirectional Audio Bridge */}
      <section className="bg-[#11161F] border border-[#232C3D] rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xs font-semibold text-slate-300 tracking-wide">
              USB Audio CODEC Bridge
            </h2>
            <p className="text-[11px] font-mono text-slate-500 mt-0.5">
              {state.audioBackend === 'alsa-pcm'
                ? `ALSA Hardware · ${state.sampleRate / 1000} kHz`
                : state.audioBackend === 'virtual-synth'
                  ? `Virtual Monitor · ${state.sampleRate / 1000} kHz`
                  : 'Audio Stream Idle'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleAudio}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                audioEnabled
                  ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                  : 'bg-[#161C27] hover:bg-[#1E2736] border-[#263247] text-slate-200'
              }`}
            >
              {audioEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              {audioEnabled ? 'RX Audio On' : 'Start Audio'}
            </button>
            <button
              type="button"
              onClick={onArmMic}
              disabled={!audioEnabled}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                micArmed
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                  : 'bg-[#161C27] hover:bg-[#1E2736] border-[#263247] text-slate-300'
              }`}
              title="Enable browser microphone for remote TX voice"
            >
              {micArmed ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
              Mic
            </button>
          </div>
        </div>

        {micError && (
          <div className="flex items-center gap-2 text-xs text-amber-300 bg-amber-950/40 border border-amber-800/60 rounded px-3 py-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{micError}</span>
          </div>
        )}

        {/* RX AF Gain */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="rx-af-gain" className="text-slate-300 font-medium">
              RX AF Gain (Bridge)
            </label>
            <div className="flex items-center gap-2 font-mono tabular-nums">
              {audioEnabled && state.squelchMuted && (
                <span className="text-[11px] font-semibold text-amber-300">
                  ● MUTED ({state.model === 'FTX-1' ? 'SQL' : 'BY00'})
                </span>
              )}
              <span className="text-sky-300">{state.rxAudioGain}%</span>
            </div>
          </div>
          <input
            id="rx-af-gain"
            type="range"
            min={0}
            max={150}
            step={1}
            value={state.rxAudioGain}
            onChange={(e) => onAction('setRxAudioGain', { percent: Number(e.target.value) })}
            className="w-full rig-slider"
          />
          <div className="h-1.5 bg-[#0A0E15] rounded overflow-hidden">
            <div
              className="h-full bg-sky-400 transition-all duration-75"
              style={{ width: `${Math.min(100, Math.round(rxLevel * 100))}%` }}
            />
          </div>
        </div>

        {/* TX Mic Gain */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="tx-mic-gain" className="text-slate-300 font-medium">
              TX Mic Gain (Bridge)
            </label>
            <span className="font-mono tabular-nums text-amber-300">{state.txAudioGain}%</span>
          </div>
          <input
            id="tx-mic-gain"
            type="range"
            min={0}
            max={150}
            step={1}
            value={state.txAudioGain}
            onChange={(e) => onAction('setTxAudioGain', { percent: Number(e.target.value) })}
            className="w-full rig-slider amber"
          />
          <div className="h-1.5 bg-[#0A0E15] rounded overflow-hidden">
            <div
              className="h-full bg-amber-400 transition-all duration-75"
              style={{ width: `${Math.min(100, Math.round(txLevel * 100))}%` }}
            />
          </div>
        </div>

        {/* Radio Internal Gains (CAT AG0 / RG0 / SQ0 / MG) */}
        <div className="pt-3 border-t border-[#1D2534] space-y-2.5">
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400 w-16">Rig AF</span>
            <input
              type="range"
              min={0}
              max={255}
              value={state.afGain}
              onChange={(e) => onAction('setAfGain', { value: Number(e.target.value) })}
              className="flex-1 rig-slider"
            />
            <span className="text-xs font-mono tabular-nums text-slate-300 w-8 text-right">
              {state.afGain}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400 w-16">RF Gain</span>
            <input
              type="range"
              min={0}
              max={255}
              value={state.rfGain}
              onChange={(e) => onAction('setRfGain', { value: Number(e.target.value) })}
              className="flex-1 rig-slider"
            />
            <span className="text-xs font-mono tabular-nums text-slate-300 w-8 text-right">
              {state.rfGain}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onAction('setSquelch', { value: 0 })}
              title="Squelch level (SQ0). Click label to open squelch (0)"
              className="text-xs text-slate-400 hover:text-sky-300 w-16 text-left transition-colors cursor-pointer"
            >
              Squelch
            </button>
            <input
              type="range"
              min={0}
              max={state.model === 'FTX-1' ? 255 : 100}
              value={state.squelch}
              onChange={(e) => onAction('setSquelch', { value: Number(e.target.value) })}
              className="flex-1 rig-slider"
            />
            <span className="text-xs font-mono tabular-nums text-slate-300 w-8 text-right">
              {state.squelch}
            </span>
          </div>
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Squelch Gate</span>
              <span
                className={`font-mono text-[11px] font-semibold ${
                  state.squelchGateMode === 'open'
                    ? 'text-sky-300'
                    : state.squelchMuted
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }`}
              >
                {state.squelchGateMode === 'open'
                  ? '● BYPASS (OPEN)'
                  : state.squelchMuted
                    ? state.model === 'FTX-1'
                      ? '● MUTED (RI0 SQL)'
                      : '● MUTED (BY00)'
                    : state.model === 'FTX-1'
                      ? '● OPEN (RI0 BUSY)'
                      : '● OPEN (BY10)'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onAction('setSquelchGate', { mode: 'auto' })}
                title={
                  state.model === 'FTX-1'
                    ? 'Automatically mute RX USB audio when FTX-1 RI0; P8 reports SQL Closed (0) and unmute on SQL Open (1)'
                    : 'Automatically mute RX USB audio when FT-710 / FTDX-3000 BY; reports squelch/TSQ closed (BY00;)'
                }
                className={`py-1.5 px-2 text-[11px] font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  state.squelchGateMode === 'auto'
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                    : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                }`}
              >
                {state.model === 'FTX-1' ? 'Auto (RI0;)' : 'Auto (BY;)'}
              </button>
              <button
                type="button"
                onClick={() => onAction('setSquelchGate', { mode: 'open' })}
                title="Bypass audio gate for digital modes or weak-signal listening"
                className={`py-1.5 px-2 text-[11px] font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  state.squelchGateMode === 'open'
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                }`}
              >
                Always Open
              </button>
            </div>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <span className="text-xs text-slate-400 w-16">Rig Mic</span>
            <input
              type="range"
              min={0}
              max={100}
              value={state.micGain}
              onChange={(e) => onAction('setMicGain', { value: Number(e.target.value) })}
              className="flex-1 rig-slider amber"
            />
            <span className="text-xs font-mono tabular-nums text-slate-300 w-8 text-right">
              {state.micGain}
            </span>
          </div>
        </div>
      </section>

      {/* Collapsible Raw Yaesu CAT Console */}
      <section className="bg-[#11161F] border border-[#232C3D] rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setShowCatTerminal((prev) => !prev)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-semibold text-slate-300 hover:bg-[#161D29] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-sky-400" />
            CAT Protocol Monitor (AI1: {state.aiEnabled ? 'ON' : 'OFF'})
          </span>
          <span className="font-mono text-slate-500">{showCatTerminal ? 'Hide' : 'Show'}</span>
        </button>

        {showCatTerminal && (
          <div className="px-4 pb-4 space-y-2.5 border-t border-[#1D2534]">
            <div className="mt-3 h-40 overflow-y-auto bg-[#080B10] border border-[#1B2433] rounded p-2.5 font-mono text-[11px] space-y-1">
              {catLog.length === 0 ? (
                <div className="text-slate-500">Waiting for CAT traffic...</div>
              ) : (
                catLog.slice(-30).map((entry, idx) => (
                  <div key={`${entry.ts}-${idx}`} className="flex items-baseline gap-2">
                    <span
                      className={
                        entry.dir === 'TX'
                          ? 'text-sky-400 font-semibold w-7 shrink-0'
                          : entry.dir === 'RX'
                            ? 'text-emerald-400 font-semibold w-7 shrink-0'
                            : 'text-amber-400 font-semibold w-7 shrink-0'
                      }
                    >
                      {entry.dir}
                    </span>
                    <span className="text-slate-300 break-all">{entry.frame}</span>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleRawCatSubmit} className="flex gap-2">
              <input
                type="text"
                value={rawCatInput}
                onChange={(e) => setRawCatInput(e.target.value)}
                placeholder="e.g. FA; or MD02; or ID;"
                className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-[#0A0D12] border border-[#263247] rounded text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-semibold rounded bg-[#1A2434] hover:bg-[#233046] border border-[#2B3950] text-sky-300 flex items-center gap-1 cursor-pointer"
              >
                <Send className="w-3 h-3" />
                Send
              </button>
            </form>
          </div>
        )}
      </section>
    </aside>
  );
};
