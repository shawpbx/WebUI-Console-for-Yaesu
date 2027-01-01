import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Copy,
  Delete,
  GitFork,
  Keyboard,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  Power,
  RadioTower,
  RefreshCw,
  Repeat,
  Settings,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import {
  BAND_BUTTONS,
  CTCSS_TONES,
  CW_DATA_FILTER_STEPS,
  DCS_CODES,
  MODE_NAME_MAP,
  MODE_OPTIONS,
  SSB_FILTER_STEPS,
  getRepeaterBandInfo,
  type MemoryChannel,
  type RadioProfile,
  type RadioState,
  type RepeaterShift,
  type ToneMode,
} from '../types';
import { PTT_KEY_PRESETS, type PttKeybindConfig } from '../utils/pttKeybind';
import { TouchVfoWheel } from './TouchVfoWheel';

type TouchOverlay = 'keypad' | 'band' | 'mode' | 'dsp' | 'repeater' | 'qx18' | null;

const TUNING_STEPS: Array<{ hz: number; label: string }> = [
  { hz: 10, label: '10 Hz' },
  { hz: 100, label: '100 Hz' },
  { hz: 1_000, label: '1 kHz' },
  { hz: 5_000, label: '5 kHz' },
  { hz: 25_000, label: '25 kHz' },
];

function formatMhzDisplay(hz: number): { mhz: string; khz: string; sub: string } {
  const padded = String(Math.max(0, Math.round(hz))).padStart(9, '0');
  const mhzNum = parseInt(padded.slice(0, 3), 10);
  return {
    mhz: String(mhzNum),
    khz: padded.slice(3, 6),
    sub: padded.slice(6, 9),
  };
}

function formatSMeterLabel(raw: number): string {
  if (raw <= 130) {
    const s = Math.min(9, Math.max(0, Math.round((raw / 130) * 9)));
    return `S${s}`;
  }
  const over = Math.round(((raw - 130) / 125) * 60);
  return `S9+${over}`;
}

interface MaestroConsoleProps {
  state: RadioState;
  profiles: RadioProfile[];
  memories: MemoryChannel[];
  wsConnected: boolean;
  audioEnabled: boolean;
  micArmed: boolean;
  analyser: AnalyserNode | null;
  pttKeybind: PttKeybindConfig;
  pttCapturingSlot: 'ptt' | 'mox' | null;
  pttKeyHeld: boolean;
  onUpdatePttKeybind: (patch: Partial<PttKeybindConfig>) => void;
  onSetPttCapturingSlot: (slot: 'ptt' | 'mox' | null) => void;
  onSelectProfile: (profileId: string) => void;
  onAction: (action: string, payload?: Record<string, unknown>) => void;
  onToggleAudio: () => void;
  onArmMic: () => void;
  onPttChange: (active: boolean, mode: 'ptt' | 'mox') => void;
  onOpenMemories: () => void;
  onOpenConfig: () => void;
  onExitMaestro: () => void;
}

export const MaestroConsole: React.FC<MaestroConsoleProps> = ({
  state,
  profiles,
  memories,
  wsConnected,
  audioEnabled,
  micArmed,
  analyser,
  pttKeybind,
  pttCapturingSlot,
  pttKeyHeld,
  onUpdatePttKeybind,
  onSetPttCapturingSlot,
  onSelectProfile,
  onAction,
  onToggleAudio,
  onArmMic,
  onPttChange,
  onOpenMemories,
  onOpenConfig,
  onExitMaestro,
}) => {
  const [stepHz, setStepHz] = useState<number>(1_000);
  const [dialLocked, setDialLocked] = useState(false);
  const [overlay, setOverlay] = useState<TouchOverlay>(null);
  const [keypadValue, setKeypadValue] = useState('');
  const [afSource, setAfSource] = useState<'bridge' | 'rig'>('bridge');
  const [confirmOff, setConfirmOff] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(Boolean(document.fullscreenElement));
  const [customOffsetInput, setCustomOffsetInput] = useState(String(state.repeaterOffsetKHz));
  const fftCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setCustomOffsetInput(String(state.repeaterOffsetKHz));
  }, [state.repeaterOffsetKHz]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!confirmOff) return;
    const t = setTimeout(() => setConfirmOff(false), 6000);
    return () => clearTimeout(t);
  }, [confirmOff]);

  // Subtle live AF-FFT bar strip inside the meter row
  useEffect(() => {
    const canvas = fftCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      if (analyser && data && audioEnabled && !state.squelchMuted) {
        analyser.getByteFrequencyData(data);
        const bars = 40;
        const binStep = Math.max(1, Math.floor((data.length * 0.45) / bars));
        const barW = w / bars;
        for (let i = 0; i < bars; i++) {
          const val = data[i * binStep] ?? 0;
          const bh = Math.max(1, (val / 255) * h);
          ctx.fillStyle = state.txActive ? 'rgba(251, 113, 133, 0.7)' : 'rgba(56, 189, 248, 0.65)';
          ctx.fillRect(i * barW + 1, h - bh, Math.max(1, barW - 2), bh);
        }
      } else {
        ctx.fillStyle = 'rgba(51, 65, 85, 0.45)';
        ctx.fillRect(0, h - 2, w, 1);
      }

      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [analyser, audioEnabled, state.squelchMuted, state.txActive]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  const maxHz =
    state.model === 'FTX-1'
      ? 470_000_000
      : state.model === 'FTDX-3000'
        ? 56_000_000
        : 75_000_000;
  const maxSquelch = state.model === 'FTX-1' ? 255 : 100;
  const hasAntennaSwitch =
    (state.model === 'FTX-1' && state.ftx1HeadType === 'optima') ||
    state.model === 'FTDX-3000';
  const antennaMax = state.model === 'FTDX-3000' ? 3 : 2;
  const ftx1Serial = state.model === 'FTX-1' && state.transport === 'serial';

  const vfoAParts = formatMhzDisplay(state.vfoAHz);
  const vfoBParts = formatMhzDisplay(state.vfoBHz);
  const visibleBands = BAND_BUTTONS.filter((b) => !b.ftx1Only || state.model === 'FTX-1');
  const visibleModes = MODE_OPTIONS.filter((m) => !m.ftx1Only || state.model === 'FTX-1');
  const isSsb = state.modeA === '1' || state.modeA === '2';
  const filterSteps = isSsb ? SSB_FILTER_STEPS : CW_DATA_FILTER_STEPS;
  const fixedFilterMode = ['4', '5', 'A', 'B', 'D', 'F', 'H', 'I'].includes(state.modeA);
  const repeaterBand = getRepeaterBandInfo(state.vfoAHz);

  const toneModeOptions: Array<{ id: ToneMode; label: string }> =
    state.model === 'FTX-1'
      ? [
          { id: 'off', label: 'OFF' },
          { id: 'enc', label: 'CTCSS Enc' },
          { id: 'tsq', label: 'CTCSS TSQ' },
          { id: 'dcs', label: 'DCS' },
        ]
      : [
          { id: 'off', label: 'OFF' },
          { id: 'enc', label: 'CTCSS Enc' },
          { id: 'tsq', label: 'CTCSS TSQ' },
        ];

  const shiftTag =
    state.repeaterShift === 'plus'
      ? `+${(state.repeaterOffsetKHz / 1000).toFixed(2)} MHz`
      : state.repeaterShift === 'minus'
        ? `-${(state.repeaterOffsetKHz / 1000).toFixed(2)} MHz`
        : null;
  const toneTag =
    state.toneMode === 'enc'
      ? `ENC ${CTCSS_TONES[state.ctcssIndex] ?? '88.5'}`
      : state.toneMode === 'tsq'
        ? `TSQ ${CTCSS_TONES[state.ctcssIndex] ?? '88.5'}`
        : state.toneMode === 'dcs'
          ? `D${DCS_CODES[state.dcsIndex] ?? '023'}`
          : null;

  const commitKeypad = (unit: 'mhz' | 'khz') => {
    const val = parseFloat(keypadValue);
    if (!Number.isNaN(val) && val > 0) {
      const hz =
        unit === 'khz'
          ? Math.round(val * 1000)
          : val > 1000
            ? Math.round(val * 1000)
            : Math.round(val * 1_000_000);
      onAction('setFreqA', { hz });
    }
    setKeypadValue('');
    setOverlay(null);
  };

  const sMeterPct = Math.min(100, Math.round((state.sMeterRaw / 255) * 100));
  const poPct = Math.min(100, Math.round((state.poMeterRaw / 255) * 100));
  const swrPct = Math.min(100, Math.round((state.swrRaw / 255) * 100));

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#0A0D12] text-slate-100 flex flex-col select-none">
      {/* Row 1: Compact 46px Instrument Top Bar (Sized for 1024x600 Touch Kiosk) */}
      <header className="h-[46px] shrink-0 px-3 border-b border-[#1E2736] bg-[#0D1118] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {/* Rig Selector Segmented Strip */}
          <div className="flex items-center gap-1 bg-[#080B10] border border-[#1E2736] rounded p-0.5 shrink-0">
            {profiles.map((p) => {
              const active = p.id === state.profileId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectProfile(p.id)}
                  className={`px-2.5 h-8 text-xs font-mono font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-400/70'
                      : 'text-slate-400 hover:text-slate-100 border border-transparent'
                  }`}
                >
                  {p.model}
                </button>
              );
            })}
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs font-mono text-slate-400 truncate">
            <span
              className={`flex items-center gap-1 font-semibold ${
                !state.powerOn
                  ? 'text-slate-500'
                  : wsConnected && state.connected
                    ? 'text-emerald-400'
                    : 'text-amber-400'
              }`}
            >
              {wsConnected && state.connected ? (
                <Wifi className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              {!state.powerOn ? 'OFF' : wsConnected && state.connected ? 'CAT' : 'SYNC'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums text-slate-300">{state.vddVolts.toFixed(1)}V</span>
            {state.hiSwr && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-rose-400 font-bold">HI-SWR</span>
              </>
            )}
          </div>
        </div>

        {/* Right Quick Instrument Utilities */}
        <div className="flex items-center gap-1.5 shrink-0">
          {hasAntennaSwitch && (
            <button
              type="button"
              onClick={() => {
                const nextPort = ((state.antennaPort % antennaMax) + 1) as 1 | 2 | 3;
                onAction('setAntenna', { port: nextPort });
              }}
              className="h-8 px-2.5 text-xs font-mono font-semibold rounded bg-[#141B26] hover:bg-[#1E293B] border border-[#263348] text-sky-300 whitespace-nowrap cursor-pointer"
              title="Cycle HF Antenna port"
            >
              ANT {state.antennaPort}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleAudio}
            className={`h-8 px-2.5 text-xs font-semibold rounded border flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              audioEnabled
                ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                : 'bg-[#141B26] border-[#263348] text-slate-300'
            }`}
          >
            {audioEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            Audio
          </button>

          <button
            type="button"
            onClick={onArmMic}
            disabled={!audioEnabled}
            className={`h-8 px-2.5 text-xs font-semibold rounded border flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-40 ${
              micArmed
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                : 'bg-[#141B26] border-[#263348] text-slate-300'
            }`}
          >
            {micArmed ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
            Mic
          </button>

          {state.powerOn ? (
            confirmOff ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmOff(false);
                  onAction('setRadioPower', { on: false });
                }}
                className="h-8 px-2.5 text-xs font-semibold rounded bg-rose-600 border border-rose-400 text-white whitespace-nowrap cursor-pointer"
              >
                Confirm Off
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmOff(true)}
                title="Power off transceiver"
                className="h-8 w-8 rounded bg-[#1A1318] border border-rose-800/70 text-rose-300 flex items-center justify-center cursor-pointer"
              >
                <Power className="w-3.5 h-3.5" />
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() =>
                ftx1Serial ? onAction('reconnect') : onAction('setRadioPower', { on: true })
              }
              className="h-8 px-2.5 text-xs font-semibold rounded bg-emerald-500/20 border border-emerald-400 text-emerald-200 flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              {ftx1Serial ? <RefreshCw className="w-3.5 h-3.5" /> : <Power className="w-3.5 h-3.5" />}
              {ftx1Serial ? 'Sync' : 'On'}
            </button>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen (1024x600 Kiosk)'}
            className="h-8 w-8 rounded bg-[#141B26] hover:bg-[#1E293B] border border-[#263348] text-slate-300 flex items-center justify-center cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onOpenConfig}
            title="Hardware & Radio Settings"
            className="h-8 w-8 rounded bg-[#141B26] hover:bg-[#1E293B] border border-[#263348] text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onExitMaestro}
            className="h-8 px-2.5 text-xs font-semibold rounded bg-[#141B26] hover:bg-[#1E293B] border border-[#263348] text-slate-200 flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Monitor className="w-3.5 h-3.5 text-sky-400" />
            Desktop
          </button>
        </div>
      </header>

      {/* Row 2: Zero-Scroll 12-Column Maestro Console Workspace */}
      <main className="flex-1 min-h-0 grid grid-cols-12 gap-2.5 p-2.5">
        {/* LEFT 7 COLUMNS: Dual VFO + Meter + Touch Sliders + Function Strip */}
        <div className="col-span-7 flex flex-col gap-2.5 min-h-0">
          {/* VFO-A / VFO-B & Live Meter Instrument Card */}
          <section className="bg-[#11161F] border border-[#232C3D] rounded-lg p-3 flex flex-col gap-2 shrink-0">
            {/* VFO-A Status Line */}
            <div className="flex items-center justify-between gap-2 text-xs font-mono">
              <div className="flex items-center gap-1.5 min-w-0 truncate">
                <span
                  className={`font-semibold ${
                    state.vfoMemoryMode === 'memory' ? 'text-amber-300' : 'text-sky-400'
                  }`}
                >
                  {state.vfoMemoryMode === 'memory'
                    ? `MEM ${String(state.memoryChannel).padStart(2, '0')}`
                    : 'VFO-A'}
                </span>
                <span className="text-slate-600">/</span>
                <span className="text-slate-100 font-semibold">{MODE_NAME_MAP[state.modeA]}</span>
                <span className="text-slate-600">/</span>
                <span className="text-slate-400">{state.filterWidthLabel}</span>
                {shiftTag && (
                  <>
                    <span className="text-slate-600">/</span>
                    <span className="text-amber-300 font-semibold">{shiftTag}</span>
                  </>
                )}
                {toneTag && (
                  <>
                    <span className="text-slate-600">/</span>
                    <span className="text-emerald-400 font-semibold">{toneTag}</span>
                  </>
                )}
              </div>
              <span
                className={`font-semibold shrink-0 ${
                  !state.powerOn
                    ? 'text-slate-500'
                    : state.txActive
                      ? 'text-rose-400'
                      : 'text-emerald-400'
                }`}
              >
                {!state.powerOn ? '● OFF' : state.txActive ? '● ON AIR' : '● RX'}
              </span>
            </div>

            {/* Oversized Tappable VFO-A Frequency + VFO-B Mini Strip */}
            <div className="flex items-end justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setKeypadValue('');
                  setOverlay('keypad');
                }}
                title="Tap to enter frequency on touch keypad"
                className="text-left font-mono tabular-nums tracking-tight leading-none py-1 px-2 -mx-2 rounded hover:bg-[#172030] active:bg-sky-500/15 transition-colors cursor-pointer"
              >
                <span
                  className={`text-[2.5rem] lg:text-[3rem] font-bold ${
                    state.txActive && !state.txOnSub ? 'text-rose-400' : 'text-sky-300'
                  }`}
                >
                  {vfoAParts.mhz}.{vfoAParts.khz}
                </span>
                <span
                  className={`text-2xl lg:text-3xl font-semibold opacity-80 ${
                    state.txActive && !state.txOnSub ? 'text-rose-400' : 'text-sky-300'
                  }`}
                >
                  .{vfoAParts.sub}
                </span>
                <span className="text-xs text-slate-500 ml-1.5">MHz</span>
              </button>

              <div className="text-right font-mono tabular-nums shrink-0 pb-1">
                <div className="text-[10px] text-amber-400 font-semibold">
                  VFO-B · {MODE_NAME_MAP[state.modeB]} {state.split ? '· SPLIT' : ''}
                </div>
                <div className="text-base font-semibold text-amber-300">
                  {vfoBParts.mhz}.{vfoBParts.khz}.{vfoBParts.sub}
                </div>
              </div>
            </div>

            {/* VFO Action Buttons (Touch-Sized 40px) */}
            <div className="grid grid-cols-6 gap-1.5">
              <button
                type="button"
                onClick={() => onAction('copyAToB')}
                className="h-9 rounded bg-[#151D2B] active:bg-sky-500/20 border border-[#263348] text-xs font-mono font-semibold text-slate-200 flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy className="w-3 h-3 text-sky-400" />
                A=B
              </button>
              <button
                type="button"
                onClick={() => onAction('swapVfo')}
                className="h-9 rounded bg-[#151D2B] active:bg-sky-500/20 border border-[#263348] text-xs font-mono font-semibold text-slate-200 flex items-center justify-center gap-1 cursor-pointer"
              >
                <ArrowLeftRight className="w-3 h-3 text-sky-400" />
                A↔B
              </button>
              <button
                type="button"
                onClick={() => onAction('setSplit', { enabled: !state.split })}
                className={`h-9 rounded border text-xs font-mono font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                  state.split
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : 'bg-[#151D2B] border-[#263348] text-slate-200'
                }`}
              >
                <GitFork className="w-3 h-3" />
                SPLIT
              </button>
              <button
                type="button"
                onClick={() => onAction('toggleVfoMemory')}
                className={`h-9 rounded border text-xs font-mono font-semibold cursor-pointer ${
                  state.vfoMemoryMode === 'memory'
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : 'bg-[#151D2B] border-[#263348] text-slate-200'
                }`}
              >
                V/M
              </button>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => onAction('stepMemory', { direction: 'down' })}
                  aria-label="Previous Memory Channel"
                  className="h-9 rounded bg-[#151D2B] active:bg-sky-500/20 border border-[#263348] text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onAction('stepMemory', { direction: 'up' })}
                  aria-label="Next Memory Channel"
                  className="h-9 rounded bg-[#151D2B] active:bg-sky-500/20 border border-[#263348] text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={onOpenMemories}
                className="h-9 rounded bg-[#151D2B] active:bg-sky-500/20 border border-[#263348] text-xs font-mono font-semibold text-sky-300 flex items-center justify-center gap-1 cursor-pointer"
              >
                <Bookmark className="w-3 h-3" />
                MEM{memories.length > 0 ? ` ${memories.length}` : ''}
              </button>
            </div>

            {/* Live Meter + AF-FFT Strip */}
            <div className="grid grid-cols-12 gap-2.5 items-center pt-1.5 border-t border-[#1A2332]">
              <div className="col-span-8 space-y-1">
                {!state.txActive ? (
                  <>
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-slate-400">S-METER</span>
                      <span className="text-sky-300 font-semibold">
                        {formatSMeterLabel(state.sMeterRaw)} · {state.sMeterDbm} dBm
                      </span>
                    </div>
                    <div className="h-2.5 bg-[#080B10] border border-[#1E2736] rounded overflow-hidden">
                      <div
                        className={`h-full transition-all duration-75 ${
                          state.sMeterRaw > 130 ? 'bg-amber-400' : 'bg-sky-400'
                        }`}
                        style={{ width: `${sMeterPct}%` }}
                      />
                    </div>
                  </>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-mono tabular-nums">
                        <span className="text-slate-400">PO</span>
                        <span className="text-rose-300 font-semibold">{state.poWatts} W</span>
                      </div>
                      <div className="h-2.5 bg-[#080B10] border border-[#1E2736] rounded overflow-hidden">
                        <div
                          className="h-full bg-rose-500 transition-all duration-75"
                          style={{ width: `${poPct}%` }}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-mono tabular-nums">
                        <span className="text-slate-400">SWR</span>
                        <span
                          className={`font-semibold ${
                            state.swrRatio >= 2.5 ? 'text-rose-400' : 'text-amber-300'
                          }`}
                        >
                          {state.swrRatio.toFixed(1)}:1
                        </span>
                      </div>
                      <div className="h-2.5 bg-[#080B10] border border-[#1E2736] rounded overflow-hidden">
                        <div
                          className={`h-full transition-all duration-75 ${
                            state.swrRatio >= 2.5 ? 'bg-rose-500' : 'bg-amber-400'
                          }`}
                          style={{ width: `${swrPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Compact Real-Time AF-FFT Bar Spectrum */}
              <div className="col-span-4 bg-[#080B10] border border-[#1E2736] rounded p-1 h-9 flex items-end">
                <canvas ref={fftCanvasRef} width={160} height={26} className="w-full h-full" />
              </div>
            </div>
          </section>

          {/* Fingertip Parameter Sliders Deck (AF Gain, Squelch + Gate, RF Power) */}
          <section className="flex-1 min-h-0 bg-[#11161F] border border-[#232C3D] rounded-lg px-3.5 py-2.5 flex flex-col justify-around gap-1">
            {/* AF Gain (Bridge or Rig AF toggle) */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setAfSource((prev) => (prev === 'bridge' ? 'rig' : 'bridge'))}
                className="w-24 h-8 rounded bg-[#151D2B] border border-[#263348] text-[11px] font-mono font-semibold text-sky-300 shrink-0 cursor-pointer"
                title="Tap to switch between Bridge Audio Gain and Rig AF Gain"
              >
                {afSource === 'bridge' ? 'AF BRIDGE' : 'RIG AF'}
              </button>
              <input
                type="range"
                min={0}
                max={afSource === 'bridge' ? 150 : 255}
                value={afSource === 'bridge' ? state.rxAudioGain : state.afGain}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (afSource === 'bridge') onAction('setRxAudioGain', { percent: v });
                  else onAction('setAfGain', { value: v });
                }}
                aria-label="AF Gain"
                className="flex-1 touch-slider"
              />
              <span className="w-12 text-right text-sm font-mono font-semibold tabular-nums text-sky-300 shrink-0">
                {afSource === 'bridge' ? `${state.rxAudioGain}%` : state.afGain}
              </span>
            </div>

            {/* Squelch + Auto Squelch Gate Toggle */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  onAction('setSquelchGate', {
                    mode: state.squelchGateMode === 'auto' ? 'open' : 'auto',
                  })
                }
                className={`w-24 h-8 rounded border text-[11px] font-mono font-semibold shrink-0 cursor-pointer ${
                  state.squelchGateMode === 'auto'
                    ? state.squelchMuted
                      ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                      : 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                    : 'bg-[#151D2B] border-[#263348] text-slate-300'
                }`}
                title="Tap to toggle Auto Squelch Audio Gate vs Always Open"
              >
                {state.squelchGateMode === 'open'
                  ? 'SQL OPEN'
                  : state.squelchMuted
                    ? 'SQL MUTE'
                    : 'SQL AUTO'}
              </button>
              <input
                type="range"
                min={0}
                max={maxSquelch}
                value={state.squelch}
                onChange={(e) => onAction('setSquelch', { value: Number(e.target.value) })}
                aria-label="Squelch"
                className="flex-1 touch-slider emerald"
              />
              <span className="w-12 text-right text-sm font-mono font-semibold tabular-nums text-emerald-300 shrink-0">
                {state.squelch}
              </span>
            </div>

            {/* RF Transmit Power */}
            <div className="flex items-center gap-3">
              <span className="w-24 h-8 rounded bg-[#151D2B] border border-[#263348] text-[11px] font-mono font-semibold text-amber-300 flex items-center justify-center shrink-0">
                RF PWR
              </span>
              <input
                type="range"
                min={state.minPowerWatts}
                max={state.maxPowerWatts}
                value={Math.min(state.maxPowerWatts, state.rfPowerWatts)}
                onChange={(e) => onAction('setPower', { watts: Number(e.target.value) })}
                aria-label="RF Transmit Power"
                className="flex-1 touch-slider amber"
              />
              <span className="w-12 text-right text-sm font-mono font-semibold tabular-nums text-amber-300 shrink-0">
                {state.rfPowerWatts}W
              </span>
            </div>
          </section>

          {/* Bottom 6-Button Touch Function Bar (48px tall) */}
          <section className="shrink-0 grid grid-cols-6 gap-1.5">
            <button
              type="button"
              onClick={() => setOverlay('band')}
              className="h-12 rounded-lg bg-[#141C2A] hover:bg-[#1C273A] active:bg-sky-500/20 border border-[#263348] text-xs font-mono font-semibold text-slate-100 cursor-pointer"
            >
              BAND
            </button>
            <button
              type="button"
              onClick={() => setOverlay('mode')}
              className="h-12 rounded-lg bg-[#141C2A] hover:bg-[#1C273A] active:bg-sky-500/20 border border-[#263348] text-xs font-mono font-semibold text-sky-300 cursor-pointer"
            >
              {MODE_NAME_MAP[state.modeA]}
            </button>
            <button
              type="button"
              onClick={() => setOverlay('dsp')}
              className={`h-12 rounded-lg border text-xs font-mono font-semibold flex flex-col items-center justify-center leading-tight cursor-pointer ${
                state.dnrLevel > 0 || state.nbLevel > 0 || state.autoNotch
                  ? 'bg-sky-500/15 border-sky-400/70 text-sky-300'
                  : 'bg-[#141C2A] border-[#263348] text-slate-200'
              }`}
            >
              <span>DSP</span>
              <span className="text-[10px] text-slate-400">
                {state.dnrLevel > 0 ? `DNR ${state.dnrLevel}` : state.preamp === 0 ? 'IPO' : `AMP${state.preamp}`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setOverlay('repeater')}
              className={`h-12 rounded-lg border text-xs font-mono font-semibold flex flex-col items-center justify-center leading-tight cursor-pointer ${
                state.repeaterShift !== 'simplex' || state.toneMode !== 'off'
                  ? 'bg-emerald-500/15 border-emerald-400/70 text-emerald-300'
                  : 'bg-[#141C2A] border-[#263348] text-slate-200'
              }`}
            >
              <span>RPT</span>
              <span className="text-[10px] text-slate-400">
                {state.repeaterShift === 'simplex' ? 'SIMP' : state.repeaterShift === 'plus' ? '+RPT' : '-RPT'}
              </span>
            </button>
            <button
              type="button"
              onClick={() =>
                onAction('setAtu', { mode: state.atuState === 'off' ? 'on' : 'off' })
              }
              className={`h-12 rounded-lg border text-xs font-mono font-semibold flex flex-col items-center justify-center leading-tight cursor-pointer ${
                state.atuState === 'on' || state.atuState === 'tuning'
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                  : 'bg-[#141C2A] border-[#263348] text-slate-300'
              }`}
            >
              <span>ATU</span>
              <span className="text-[10px]">
                {state.atuState === 'off' ? 'BYP' : 'IN'}
              </span>
            </button>
            <button
              type="button"
              onClick={() =>
                onAction('setAtu', { mode: state.atuState === 'tuning' ? 'off' : 'tune' })
              }
              className={`h-12 rounded-lg border text-xs font-mono font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                state.atuState === 'tuning'
                  ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                  : 'bg-[#141C2A] hover:bg-amber-500/15 border-[#263348] text-amber-300'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              {state.atuState === 'tuning' ? 'STOP' : 'TUNE'}
            </button>
          </section>
        </div>

        {/* RIGHT 5 COLUMNS: Tactile Rotary VFO Wheel + Oversized PTT / QX-18 Dock */}
        <div className="col-span-5 flex flex-col justify-between gap-2.5 min-h-0">
          {/* Rotary VFO Tuning Stage */}
          <section className="flex-1 min-h-0 bg-[#11161F] border border-[#232C3D] rounded-lg px-3 py-2.5 flex flex-col items-center justify-between">
            <div className="w-full flex items-center justify-between text-xs font-mono">
              <span className="text-slate-300 font-semibold">Rotary VFO Wheel</span>
              <button
                type="button"
                onClick={() => {
                  setKeypadValue('');
                  setOverlay('keypad');
                }}
                className="text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                Keypad Entry
              </button>
            </div>

            <div className="flex-1 flex items-center justify-center w-full min-h-0">
              <TouchVfoWheel
                frequencyHz={state.vfoAHz}
                maxHz={maxHz}
                stepHz={stepHz}
                locked={dialLocked}
                txActive={state.txActive}
                onTune={(newHz) => onAction('setFreqA', { hz: newHz })}
                onToggleLock={() => setDialLocked((prev) => !prev)}
              />
            </div>

            {/* Step Size Selector */}
            <div className="grid grid-cols-5 gap-1 w-full">
              {TUNING_STEPS.map((st) => {
                const active = stepHz === st.hz;
                return (
                  <button
                    key={st.hz}
                    type="button"
                    onClick={() => setStepHz(st.hz)}
                    className={`h-9 text-[11px] font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                        : 'bg-[#151D2B] border-[#263348] text-slate-300'
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Maestro PTT / MOX + QX-18 Physical PTT Status Bar */}
          <section className="shrink-0 bg-[#11161F] border border-[#232C3D] rounded-lg p-2.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-slate-400">
                TX · TOT {state.txTimeoutSec > 0 ? `${state.txTimeoutSec}s` : 'OFF'}
              </span>
              <button
                type="button"
                onClick={() => setOverlay('qx18')}
                className={`flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold cursor-pointer ${
                  pttKeyHeld
                    ? 'bg-rose-600 border-rose-400 text-white'
                    : pttKeybind.enabled
                      ? 'bg-[#151D2B] border-sky-500/50 text-sky-300'
                      : 'bg-[#151D2B] border-[#263348] text-slate-400'
                }`}
                title="Configure QX-18 USB speaker-mic physical PTT keybind"
              >
                <Keyboard className="w-3 h-3" />
                QX-18: {pttKeybind.enabled ? pttKeybind.pttLabel : 'OFF'}
              </button>
            </div>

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
                className={`col-span-2 h-14 rounded-lg font-bold text-sm flex items-center justify-center gap-2 border transition-colors touch-none cursor-pointer disabled:opacity-40 ${
                  state.txActive && !state.moxActive
                    ? 'bg-rose-600 border-rose-300 text-white'
                    : 'bg-[#1E1319] hover:bg-rose-950/80 border-rose-800 text-rose-200'
                }`}
              >
                <RadioTower className="w-5 h-5" />
                {state.txActive && !state.moxActive ? 'TRANSMITTING' : 'HOLD TO PTT'}
              </button>

              <button
                type="button"
                disabled={!state.powerOn}
                onClick={() => onPttChange(!state.moxActive, 'mox')}
                className={`h-14 rounded-lg font-mono font-bold text-xs border transition-colors cursor-pointer disabled:opacity-40 ${
                  state.moxActive
                    ? 'bg-rose-600 border-rose-300 text-white'
                    : 'bg-[#151D2B] border-[#263348] text-slate-200'
                }`}
              >
                MOX
                <div className="text-[10px] opacity-80">{state.moxActive ? 'ON' : 'OFF'}</div>
              </button>
            </div>
          </section>
        </div>
      </main>

      {/* TOUCH POP-OUT OVERLAYS (Zero-scroll fingertip modals for 1024x600) */}
      {overlay && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3"
          onClick={() => {
            onSetPttCapturingSlot(null);
            setOverlay(null);
          }}
        >
          <div
            className="w-full max-w-2xl max-h-[92vh] overflow-y-auto bg-[#11161F] border border-[#2B3950] rounded-lg p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#1E2736] pb-2.5">
              <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                {overlay === 'keypad' && 'Direct Frequency Keypad'}
                {overlay === 'band' && 'Select Amateur Band'}
                {overlay === 'mode' && 'Select Operating Mode'}
                {overlay === 'dsp' && (
                  <>
                    <SlidersHorizontal className="w-4 h-4 text-sky-400" />
                    DSP, Filter &amp; RF Front-End
                  </>
                )}
                {overlay === 'repeater' && (
                  <>
                    <Repeat className="w-4 h-4 text-sky-400" />
                    Repeater Shift &amp; CTCSS / DCS Tone
                  </>
                )}
                {overlay === 'qx18' && (
                  <>
                    <Keyboard className="w-4 h-4 text-sky-400" />
                    QX-18 Physical PTT Keybind Setup
                  </>
                )}
              </h2>
              <button
                type="button"
                onClick={() => {
                  onSetPttCapturingSlot(null);
                  setOverlay(null);
                }}
                className="h-9 w-9 rounded bg-[#151D2B] border border-[#263348] text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 1. Touch Numeric Frequency Keypad */}
            {overlay === 'keypad' && (
              <div className="space-y-3 max-w-md mx-auto">
                <div className="h-14 px-4 rounded bg-[#080B10] border border-sky-500/40 flex items-center justify-between font-mono">
                  <span className="text-2xl font-bold tabular-nums text-sky-300">
                    {keypadValue || (state.vfoAHz / 1_000_000).toFixed(4)}
                  </span>
                  <span className="text-xs text-slate-500">MHz / kHz</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0'].map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        setKeypadValue((prev) =>
                          key === '.' && prev.includes('.') ? prev : prev.length < 10 ? prev + key : prev
                        )
                      }
                      className="h-12 rounded-lg bg-[#151D2B] active:bg-sky-500/20 border border-[#263348] text-lg font-mono font-bold text-slate-100 cursor-pointer"
                    >
                      {key}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setKeypadValue((prev) => prev.slice(0, -1))}
                    className="h-12 rounded-lg bg-[#1B1720] active:bg-rose-500/20 border border-[#2E2534] text-slate-200 flex items-center justify-center cursor-pointer"
                  >
                    <Delete className="w-5 h-5" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setKeypadValue('')}
                    className="h-12 rounded-lg bg-[#151D2B] border border-[#263348] text-xs font-mono font-semibold text-slate-300 cursor-pointer"
                  >
                    CLEAR
                  </button>
                  <button
                    type="button"
                    onClick={() => commitKeypad('khz')}
                    className="h-12 rounded-lg bg-amber-500/20 border border-amber-400 text-sm font-mono font-bold text-amber-200 cursor-pointer"
                  >
                    kHz ENTER
                  </button>
                  <button
                    type="button"
                    onClick={() => commitKeypad('mhz')}
                    className="h-12 rounded-lg bg-sky-500 text-sm font-mono font-bold text-slate-950 cursor-pointer"
                  >
                    MHz ENTER
                  </button>
                </div>
              </div>
            )}

            {/* 2. Touch Band Grid */}
            {overlay === 'band' && (
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                {visibleBands.map((band) => (
                  <button
                    key={band.code}
                    type="button"
                    onClick={() => {
                      onAction('selectBand', { code: band.code });
                      setOverlay(null);
                    }}
                    className="h-14 rounded-lg bg-[#151D2B] hover:bg-[#1F2B3F] active:bg-sky-500/20 border border-[#263348] text-sm font-mono font-bold text-slate-100 cursor-pointer"
                  >
                    {band.label}
                  </button>
                ))}
              </div>
            )}

            {/* 3. Touch Mode Grid */}
            {overlay === 'mode' && (
              <div className="grid grid-cols-4 gap-2">
                {visibleModes.map((m) => {
                  const active = state.modeA === m.code;
                  return (
                    <button
                      key={m.code}
                      type="button"
                      onClick={() => {
                        onAction('setMode', { vfo: 0, mode: m.code });
                        setOverlay(null);
                      }}
                      className={`h-14 rounded-lg border text-sm font-mono font-bold cursor-pointer ${
                        active
                          ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                          : 'bg-[#151D2B] border-[#263348] text-slate-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* 4. Touch DSP, Filter & Front-End Overlay */}
            {overlay === 'dsp' && (
              <div className="space-y-3.5">
                {!fixedFilterMode && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-slate-400">Filter Width</span>
                      <span className="text-sky-300 font-semibold">{state.filterWidthLabel}</span>
                    </div>
                    <div className="grid grid-cols-6 gap-1.5">
                      {filterSteps.map((st) => (
                        <button
                          key={st.code}
                          type="button"
                          onClick={() => onAction('setFilterWidth', { code: st.code })}
                          className={`h-10 rounded border text-xs font-mono font-semibold cursor-pointer ${
                            state.filterWidthCode === st.code
                              ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                              : 'bg-[#151D2B] border-[#263348] text-slate-300'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-slate-400">DNR</span>
                      <span className="text-sky-300 font-semibold">
                        {state.dnrLevel === 0 ? 'OFF' : `LVL ${state.dnrLevel}`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={state.dnrMax}
                      value={state.dnrLevel}
                      onChange={(e) => onAction('setDnr', { level: Number(e.target.value) })}
                      className="w-full touch-slider"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-slate-400">Noise Blanker (NB)</span>
                      <span className="text-sky-300 font-semibold">
                        {state.nbLevel === 0 ? 'OFF' : state.nbLevel}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      value={state.nbLevel}
                      onChange={(e) => onAction('setNb', { level: Number(e.target.value) })}
                      className="w-full touch-slider"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono text-slate-400 w-16">IF Shift</span>
                  <input
                    type="range"
                    min={-1200}
                    max={1200}
                    step={20}
                    value={state.ifShiftHz}
                    onChange={(e) => onAction('setIfShift', { hz: Number(e.target.value) })}
                    className="flex-1 touch-slider"
                  />
                  <span className="text-xs font-mono tabular-nums text-slate-200 w-16 text-right">
                    {state.ifShiftHz >= 0 ? `+${state.ifShiftHz}` : state.ifShiftHz}
                  </span>
                  <button
                    type="button"
                    onClick={() => onAction('setIfShift', { hz: 0 })}
                    className="h-9 px-3 rounded bg-[#151D2B] border border-[#263348] text-xs font-mono text-slate-200 cursor-pointer"
                  >
                    Zero
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-3 pt-1">
                  <div className="space-y-1">
                    <div className="text-[11px] font-mono text-slate-400">Preamp / IPO</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(['IPO', 'AMP1', 'AMP2'] as const).map((lbl, idx) => (
                        <button
                          key={lbl}
                          type="button"
                          onClick={() => onAction('setPreamp', { value: idx })}
                          className={`h-10 rounded border text-xs font-mono font-semibold cursor-pointer ${
                            state.preamp === idx
                              ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                              : 'bg-[#151D2B] border-[#263348] text-slate-300'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-mono text-slate-400">Attenuator</div>
                    <div className={`grid gap-1 ${state.model === 'FTX-1' ? 'grid-cols-2' : 'grid-cols-4'}`}>
                      {(state.model === 'FTX-1'
                        ? [
                            { val: 0, label: 'OFF' },
                            { val: 1, label: 'ON' },
                          ]
                        : [
                            { val: 0, label: '0' },
                            { val: 1, label: '6' },
                            { val: 2, label: '12' },
                            { val: 3, label: '18' },
                          ]
                      ).map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          onClick={() => onAction('setAttenuator', { value: opt.val })}
                          className={`h-10 rounded border text-xs font-mono font-semibold cursor-pointer ${
                            state.attenuator === opt.val
                              ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                              : 'bg-[#151D2B] border-[#263348] text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-mono text-slate-400">Notch &amp; AGC</div>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => onAction('setAutoNotch', { enabled: !state.autoNotch })}
                        className={`h-10 rounded border text-xs font-mono font-semibold cursor-pointer ${
                          state.autoNotch
                            ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                            : 'bg-[#151D2B] border-[#263348] text-slate-300'
                        }`}
                      >
                        DNF
                      </button>
                      <button
                        type="button"
                        onClick={() => onAction('setAgc', { value: (state.agcMode + 1) % 5 })}
                        className="h-10 rounded border border-[#263348] bg-[#151D2B] text-xs font-mono font-semibold text-sky-300 cursor-pointer"
                      >
                        AGC {['OFF', 'FST', 'MID', 'SLW', 'AUT'][state.agcMode]}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 5. Touch Repeater & CTCSS/DCS Overlay */}
            {overlay === 'repeater' && (
              <div className="space-y-3.5">
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'simplex', label: 'Simplex' },
                      { id: 'minus', label: 'Minus (-)' },
                      { id: 'plus', label: 'Plus (+)' },
                    ] as Array<{ id: RepeaterShift; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onAction('setRepeaterShift', {
                          shift: opt.id,
                          ...(opt.id !== 'simplex' && repeaterBand
                            ? { offsetKHz: repeaterBand.defaultOffsetKHz }
                            : {}),
                        })
                      }
                      className={`h-12 rounded-lg border text-sm font-mono font-semibold cursor-pointer ${
                        state.repeaterShift === opt.id
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-[#151D2B] border-[#263348] text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-slate-400">Offset (kHz):</span>
                  <input
                    type="number"
                    disabled={!repeaterBand}
                    value={customOffsetInput}
                    onChange={(e) => setCustomOffsetInput(e.target.value)}
                    className="w-28 h-10 px-3 rounded bg-[#080B10] border border-[#263348] text-sm font-mono text-slate-100 disabled:opacity-40"
                  />
                  <button
                    type="button"
                    disabled={!repeaterBand}
                    onClick={() => {
                      const val = parseFloat(customOffsetInput);
                      if (!Number.isNaN(val) && val >= 0) {
                        onAction('setRepeaterOffset', { offsetKHz: Math.round(val) });
                      }
                    }}
                    className="h-10 px-4 rounded bg-sky-500 text-xs font-mono font-bold text-slate-950 disabled:opacity-40 cursor-pointer"
                  >
                    Apply
                  </button>
                  {repeaterBand && (
                    <button
                      type="button"
                      onClick={() =>
                        onAction('setRepeaterOffset', { offsetKHz: repeaterBand.defaultOffsetKHz })
                      }
                      className="h-10 px-3 rounded bg-[#151D2B] border border-[#263348] text-xs font-mono text-sky-300 cursor-pointer"
                    >
                      Std {repeaterBand.defaultOffsetKHz} kHz
                    </button>
                  )}
                </div>

                <div className={`grid gap-2 ${toneModeOptions.length === 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
                  {toneModeOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onAction('setToneMode', { mode: opt.id })}
                      className={`h-11 rounded-lg border text-xs font-mono font-semibold cursor-pointer ${
                        state.toneMode === opt.id
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                          : 'bg-[#151D2B] border-[#263348] text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className={`grid gap-3 ${state.model === 'FTX-1' ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  <label className="space-y-1">
                    <span className="text-xs font-mono text-slate-400">CTCSS Tone Frequency</span>
                    <select
                      value={state.ctcssIndex}
                      onChange={(e) => onAction('setCtcssIndex', { index: Number(e.target.value) })}
                      className="w-full h-11 px-3 rounded bg-[#080B10] border border-[#263348] text-sm font-mono text-slate-100"
                    >
                      {CTCSS_TONES.map((hz, idx) => (
                        <option key={hz} value={idx}>
                          {hz} Hz ({String(idx).padStart(2, '0')})
                        </option>
                      ))}
                    </select>
                  </label>
                  {state.model === 'FTX-1' && (
                    <label className="space-y-1">
                      <span className="text-xs font-mono text-slate-400">DCS Code</span>
                      <select
                        value={state.dcsIndex}
                        onChange={(e) => onAction('setDcsIndex', { index: Number(e.target.value) })}
                        className="w-full h-11 px-3 rounded bg-[#080B10] border border-[#263348] text-sm font-mono text-slate-100"
                      >
                        {DCS_CODES.map((code, idx) => (
                          <option key={code} value={idx}>
                            D{code} ({String(idx).padStart(3, '0')})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </div>
            )}

            {/* 6. QX-18 Physical PTT Keybind Overlay */}
            {overlay === 'qx18' && (
              <div className="space-y-3.5">
                <p className="text-xs text-slate-300 leading-relaxed">
                  Plug your <strong>QX-18 USB Speaker Mic</strong> into the Pi/PC in Keyboard/HID mode.
                  Tap <strong>Bind PTT1</strong> and press the side PTT switch to map it—auto-unkeys
                  safely if window focus is lost.
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdatePttKeybind({ enabled: !pttKeybind.enabled })}
                    className={`h-11 rounded-lg border text-xs font-mono font-semibold cursor-pointer ${
                      pttKeybind.enabled
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : 'bg-[#151D2B] border-[#263348] text-slate-400'
                    }`}
                  >
                    HID PTT: {pttKeybind.enabled ? 'ENABLED' : 'DISABLED'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdatePttKeybind({
                        mode: pttKeybind.mode === 'momentary' ? 'toggle' : 'momentary',
                      })
                    }
                    className="h-11 rounded-lg bg-[#151D2B] border border-[#263348] text-xs font-mono font-semibold text-sky-300 cursor-pointer"
                  >
                    Mode: {pttKeybind.mode === 'momentary' ? 'HOLD TO TALK' : 'TAP TO TOGGLE'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-3 rounded bg-[#0A0E15] border border-[#1E2736] space-y-2">
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-slate-400">PTT1 (Primary)</span>
                      <span className="text-sky-300 font-bold">{pttKeybind.pttLabel}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onSetPttCapturingSlot(pttCapturingSlot === 'ptt' ? null : 'ptt')
                      }
                      className={`w-full h-10 rounded border text-xs font-mono font-semibold cursor-pointer ${
                        pttCapturingSlot === 'ptt'
                          ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                          : 'bg-[#151D2B] border-[#263348] text-slate-200'
                      }`}
                    >
                      {pttCapturingSlot === 'ptt' ? 'Press QX-18 Button...' : 'Bind PTT1 Button'}
                    </button>
                  </div>

                  <div className="p-3 rounded bg-[#0A0E15] border border-[#1E2736] space-y-2">
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-slate-400">PTT2 (Optional MOX)</span>
                      <span className="text-amber-300 font-bold">{pttKeybind.moxLabel}</span>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onSetPttCapturingSlot(pttCapturingSlot === 'mox' ? null : 'mox')
                        }
                        className={`flex-1 h-10 rounded border text-xs font-mono font-semibold cursor-pointer ${
                          pttCapturingSlot === 'mox'
                            ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                            : 'bg-[#151D2B] border-[#263348] text-slate-200'
                        }`}
                      >
                        {pttCapturingSlot === 'mox' ? 'Press Button...' : 'Bind PTT2'}
                      </button>
                      {pttKeybind.moxCode && (
                        <button
                          type="button"
                          onClick={() => onUpdatePttKeybind({ moxCode: '', moxLabel: 'None' })}
                          className="h-10 px-2.5 rounded bg-[#151D2B] border border-[#263348] text-xs font-mono text-slate-400 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-mono text-slate-400">Quick PTT1 Presets</div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                    {PTT_KEY_PRESETS.map((preset) => (
                      <button
                        key={preset.code}
                        type="button"
                        onClick={() =>
                          onUpdatePttKeybind({
                            enabled: true,
                            pttCode: preset.code,
                            pttLabel: preset.label,
                          })
                        }
                        className={`h-10 rounded border text-xs font-mono font-semibold cursor-pointer ${
                          pttKeybind.pttCode === preset.code
                            ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                            : 'bg-[#151D2B] border-[#263348] text-slate-300'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
