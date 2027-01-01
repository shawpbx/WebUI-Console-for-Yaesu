import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Copy,
  GitFork,
} from 'lucide-react';
import {
  BAND_BUTTONS,
  CTCSS_TONES,
  DCS_CODES,
  MODE_NAME_MAP,
  type RadioState,
} from '../types';

interface VfoDisplayProps {
  state: RadioState;
  memoryCount: number;
  onAction: (action: string, payload?: Record<string, unknown>) => void;
  onOpenMemories: () => void;
}

const DIGIT_POWERS = [100_000_000, 10_000_000, 1_000_000, 100_000, 10_000, 1_000, 100, 10, 1];

interface DigitRowProps {
  hz: number;
  maxHz: number;
  accentClass: string;
  sizeClass: string;
  onTune: (newHz: number) => void;
}

const InteractiveFrequencyDigits: React.FC<DigitRowProps> = ({
  hz,
  maxHz,
  accentClass,
  sizeClass,
  onTune,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const latestRef = useRef({ hz, maxHz, onTune });
  latestRef.current = { hz, maxHz, onTune };

  const padded = String(Math.max(0, Math.round(hz))).padStart(9, '0');
  const firstNonZero = Math.min(2, padded.search(/[1-9]/));
  const leadCutoff = firstNonZero === -1 ? 2 : firstNonZero;

  const stepBy = (power: number, delta: number) => {
    const { hz: curHz, maxHz: curMax, onTune: tune } = latestRef.current;
    const next = Math.max(30_000, Math.min(curMax, curHz + delta * power));
    tune(next);
  };

  // Attach native non-passive wheel listener so e.preventDefault() reliably blocks page scroll
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY === 0) return;

      const target = e.target as HTMLElement | null;
      const digitEl = target?.closest<HTMLElement>('[data-digit-power]');
      const power = digitEl ? Number(digitEl.dataset.digitPower) : 1_000;
      if (Number.isFinite(power) && power > 0) {
        stepBy(power, e.deltaY < 0 ? 1 : -1);
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`inline-flex items-baseline font-mono tabular-nums select-none tracking-tight overscroll-contain ${sizeClass}`}
      title="Click top/bottom half of a digit or scroll mouse wheel to tune"
    >
      {DIGIT_POWERS.map((power, idx) => {
        const ch = padded[idx];
        const isLeadingZero = idx < leadCutoff;
        const isSubKHz = idx >= 6;
        return (
          <React.Fragment key={power}>
            <span
              role="spinbutton"
              tabIndex={0}
              data-digit-power={power}
              aria-label={`Tune ${power >= 1_000_000 ? `${power / 1_000_000} MHz` : power >= 1000 ? `${power / 1000} kHz` : `${power} Hz`} digit`}
              aria-valuenow={Number(ch)}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const isUpper = e.clientY - rect.top < rect.height / 2;
                stepBy(power, isUpper ? 1 : -1);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                stepBy(power, -1);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  stepBy(power, 1);
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  stepBy(power, -1);
                }
              }}
              className={`relative inline-block px-[0.04em] rounded cursor-ns-resize transition-colors hover:bg-sky-500/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ${
                isLeadingZero
                  ? 'text-slate-700'
                  : isSubKHz
                    ? 'opacity-80 text-[0.76em] ' + accentClass
                    : accentClass
              }`}
            >
              {ch}
            </span>
            {(idx === 2 || idx === 5) && (
              <span className="text-slate-500 mx-[0.04em] pointer-events-none">.</span>
            )}
          </React.Fragment>
        );
      })}
      <span className="text-xs font-mono text-slate-500 ml-2 tracking-wider">MHz</span>
    </div>
  );
};

export const VfoDisplay: React.FC<VfoDisplayProps> = ({
  state,
  memoryCount,
  onAction,
  onOpenMemories,
}) => {
  const [directInputOpen, setDirectInputOpen] = useState<'A' | 'B' | null>(null);
  const [directMhz, setDirectMhz] = useState('');
  const maxHz =
    state.model === 'FTX-1'
      ? 470_000_000
      : state.model === 'FTDX-3000'
        ? 56_000_000
        : 75_000_000;

  const openDirectEntry = (which: 'A' | 'B') => {
    const current = which === 'A' ? state.vfoAHz : state.vfoBHz;
    setDirectMhz((current / 1_000_000).toFixed(6));
    setDirectInputOpen(which);
  };

  const commitDirectEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFloat(directMhz);
    if (!Number.isNaN(parsed) && parsed > 0) {
      // If user typed kHz (e.g. 14250), convert to Hz; if MHz (e.g. 14.250), multiply by 1e6
      const hz = parsed > 1000 ? Math.round(parsed * 1000) : Math.round(parsed * 1_000_000);
      onAction(directInputOpen === 'A' ? 'setFreqA' : 'setFreqB', { hz });
    }
    setDirectInputOpen(null);
  };

  const visibleBands = BAND_BUTTONS.filter((b) => !b.ftx1Only || state.model === 'FTX-1');
  const shiftSummary =
    state.repeaterShift === 'plus'
      ? `+${(state.repeaterOffsetKHz / 1000).toFixed(2)} MHz`
      : state.repeaterShift === 'minus'
        ? `-${(state.repeaterOffsetKHz / 1000).toFixed(2)} MHz`
        : null;
  const toneSummary =
    state.toneMode === 'enc'
      ? `ENC ${CTCSS_TONES[state.ctcssIndex] ?? '88.5'} Hz`
      : state.toneMode === 'tsq'
        ? `TSQ ${CTCSS_TONES[state.ctcssIndex] ?? '88.5'} Hz`
        : state.toneMode === 'dcs'
          ? `DCS ${DCS_CODES[state.dcsIndex] ?? '023'}`
          : null;

  return (
    <section className="bg-[#11161F] border border-[#232C3D] rounded-lg p-5">
      {/* Dual VFO Readouts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* VFO-A (MAIN) */}
        <div className="xl:col-span-7 bg-[#0B0F17] border border-[#1E2838] rounded p-4 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span
                className={`font-semibold ${
                  state.vfoMemoryMode === 'memory' ? 'text-amber-300' : 'text-sky-400'
                }`}
              >
                {state.vfoMemoryMode === 'memory'
                  ? `MEM CH ${String(state.memoryChannel).padStart(2, '0')}`
                  : 'VFO-A · MAIN'}
              </span>
              <span className="text-slate-600">/</span>
              <span className="text-slate-300 font-medium">{MODE_NAME_MAP[state.modeA]}</span>
              <span className="text-slate-600">/</span>
              <span className="text-slate-400">BW {state.filterWidthLabel}</span>
              {shiftSummary && (
                <>
                  <span className="text-slate-600">/</span>
                  <span className="text-amber-300 font-semibold">RPT {shiftSummary}</span>
                </>
              )}
              {toneSummary && (
                <>
                  <span className="text-slate-600">/</span>
                  <span className="text-emerald-400 font-semibold">{toneSummary}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs font-mono">
              <span className={state.txActive && !state.txOnSub ? 'text-rose-400 font-semibold' : 'text-emerald-400'}>
                {state.txActive && !state.txOnSub ? '● TX' : '● RX'}
              </span>
              <button
                type="button"
                onClick={() => openDirectEntry('A')}
                className="text-slate-400 hover:text-sky-300 transition-colors cursor-pointer"
              >
                Direct kHz
              </button>
            </div>
          </div>

          <div className="py-2 overflow-x-auto">
            <InteractiveFrequencyDigits
              hz={state.vfoAHz}
              maxHz={maxHz}
              accentClass={state.txActive && !state.txOnSub ? 'text-rose-400' : 'text-sky-300'}
              sizeClass="text-4xl sm:text-5xl font-bold"
              onTune={(newHz) => onAction('setFreqA', { hz: newHz })}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#182030] text-xs font-mono text-slate-400">
            <span>
              IF Shift {state.ifShiftHz >= 0 ? `+${state.ifShiftHz}` : state.ifShiftHz} Hz
              {' · '}
              {state.preamp === 0 ? 'IPO' : `AMP${state.preamp}`}
              {' · '}
              ATT {state.attenuator === 0 ? 'OFF' : state.model === 'FTX-1' ? 'ON' : `${state.attenuator * 6} dB`}
            </span>
            <span>
              Click top/bottom of digit or scroll wheel to tune
            </span>
          </div>
        </div>

        {/* VFO-B (SUB) + Split / Copy Controls */}
        <div className="xl:col-span-5 bg-[#0B0F17] border border-[#1E2838] rounded p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="font-semibold text-amber-400">VFO-B · SUB</span>
                <span className="text-slate-600">/</span>
                <span className="text-slate-300">{MODE_NAME_MAP[state.modeB]}</span>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono">
                {state.split && (
                  <span className="text-amber-400 font-semibold">
                    {state.txActive && state.txOnSub ? '● TX SPLIT' : 'SPLIT ACTIVE'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => openDirectEntry('B')}
                  className="text-slate-400 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  Direct kHz
                </button>
              </div>
            </div>

            <div className="py-1.5 overflow-x-auto">
              <InteractiveFrequencyDigits
                hz={state.vfoBHz}
                maxHz={maxHz}
                accentClass={state.txActive && state.txOnSub ? 'text-rose-400' : 'text-amber-300'}
                sizeClass="text-2xl sm:text-3xl font-semibold"
                onTune={(newHz) => onAction('setFreqB', { hz: newHz })}
              />
            </div>
          </div>

          {/* VFO Action Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-3 mt-3 border-t border-[#182030]">
            <button
              type="button"
              onClick={() => onAction('copyAToB')}
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold rounded bg-[#161E2B] hover:bg-[#1E293B] border border-[#263247] text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-sky-400" />
              A = B
            </button>
            <button
              type="button"
              onClick={() => onAction('swapVfo')}
              className="flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold rounded bg-[#161E2B] hover:bg-[#1E293B] border border-[#263247] text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-sky-400" />
              A ↔ B
            </button>
            <button
              type="button"
              onClick={() => onAction('setSplit', { enabled: !state.split })}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                state.split
                  ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                  : 'bg-[#161E2B] hover:bg-[#1E293B] border-[#263247] text-slate-200'
              }`}
            >
              <GitFork className="w-3.5 h-3.5" />
              Split
            </button>
            <button
              type="button"
              onClick={() => onAction('quickSplit', { offsetHz: 5000 })}
              className="py-2 px-2.5 text-xs font-semibold rounded bg-[#161E2B] hover:bg-amber-500/15 border border-[#263247] hover:border-amber-500/50 text-amber-300 transition-colors whitespace-nowrap cursor-pointer"
              title="Copy VFO-A to VFO-B + 5 kHz and enable Split TX"
            >
              Q-Split +5k
            </button>
          </div>
        </div>
      </div>

      {/* Inline Direct Frequency Entry Bar */}
      {directInputOpen && (
        <form
          onSubmit={commitDirectEntry}
          className="mt-3 flex flex-wrap items-center gap-3 bg-[#0B0F17] border border-sky-500/40 rounded px-4 py-2.5"
        >
          <span className="text-xs font-mono text-sky-300">
            Set VFO-{directInputOpen} Frequency (MHz or kHz):
          </span>
          <input
            type="text"
            autoFocus
            value={directMhz}
            onChange={(e) => setDirectMhz(e.target.value)}
            placeholder="14.250000"
            className="w-40 px-2.5 py-1 text-sm font-mono bg-[#11161F] border border-[#2A364B] rounded text-slate-100 focus:outline-none focus:border-sky-400"
          />
          <button
            type="submit"
            className="px-3 py-1 text-xs font-semibold rounded bg-sky-500 hover:bg-sky-400 text-slate-950 cursor-pointer"
          >
            Tune
          </button>
          <button
            type="button"
            onClick={() => setDirectInputOpen(null)}
            className="px-3 py-1 text-xs font-medium rounded bg-[#1A2230] hover:bg-[#232E40] text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Band Selector & Memory Access Strip */}
      <div className="mt-4 pt-3.5 border-t border-[#1D2534] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-slate-400 mr-1.5">Band</span>
          {visibleBands.map((band) => (
            <button
              key={band.code}
              type="button"
              onClick={() => onAction('selectBand', { code: band.code })}
              className="px-2.5 py-1.5 text-xs font-mono font-medium rounded bg-[#161C27] hover:bg-[#202A3A] border border-[#242E40] text-slate-200 transition-colors whitespace-nowrap cursor-pointer"
            >
              {band.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onAction('toggleVfoMemory')}
            className={`px-3 py-1.5 text-xs font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
              state.vfoMemoryMode === 'memory'
                ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                : 'bg-[#161C27] hover:bg-[#202A3A] border-[#263247] text-slate-200'
            }`}
            title="Toggle VFO / Memory mode (VM;)"
          >
            {state.vfoMemoryMode === 'memory'
              ? `V/M · CH ${String(state.memoryChannel).padStart(2, '0')}`
              : 'V/M · VFO'}
          </button>
          <button
            type="button"
            onClick={() => onAction('stepMemory', { direction: 'down' })}
            title="Previous memory channel (CH1;)"
            className="p-1.5 rounded bg-[#161C27] hover:bg-[#202A3A] border border-[#263247] text-slate-300 hover:text-white transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onAction('stepMemory', { direction: 'up' })}
            title="Next memory channel (CH0;)"
            className="p-1.5 rounded bg-[#161C27] hover:bg-[#202A3A] border border-[#263247] text-slate-300 hover:text-white transition-colors cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenMemories}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#161E2B] hover:bg-[#1F2A3C] border border-[#2B374C] text-sky-300 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Bookmark className="w-3.5 h-3.5" />
            Memories{memoryCount > 0 ? ` (${memoryCount})` : ''}
          </button>
        </div>
      </div>
    </section>
  );
};
