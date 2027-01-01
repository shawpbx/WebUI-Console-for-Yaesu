import React, { useEffect, useState } from 'react';
import { Radio, Repeat, SlidersHorizontal, Zap } from 'lucide-react';
import {
  CTCSS_TONES,
  CW_DATA_FILTER_STEPS,
  DCS_CODES,
  MODE_OPTIONS,
  SSB_FILTER_STEPS,
  getRepeaterBandInfo,
  type RadioState,
  type RepeaterShift,
  type ToneMode,
} from '../types';

interface DspControlDeckProps {
  state: RadioState;
  onAction: (action: string, payload?: Record<string, unknown>) => void;
}

export const DspControlDeck: React.FC<DspControlDeckProps> = ({ state, onAction }) => {
  const [customOffsetInput, setCustomOffsetInput] = useState(String(state.repeaterOffsetKHz));
  const visibleModes = MODE_OPTIONS.filter((m) => !m.ftx1Only || state.model === 'FTX-1');
  const isSsb = state.modeA === '1' || state.modeA === '2';
  const filterSteps = isSsb ? SSB_FILTER_STEPS : CW_DATA_FILTER_STEPS;
  const fixedFilterMode = ['4', '5', 'A', 'B', 'D', 'F', 'H', 'I'].includes(state.modeA);
  const isFmFamily = ['4', 'A', 'B', 'F', 'H', 'I'].includes(state.modeA);
  const repeaterBand = getRepeaterBandInfo(state.vfoAHz);

  useEffect(() => {
    setCustomOffsetInput(String(state.repeaterOffsetKHz));
  }, [state.repeaterOffsetKHz]);

  const txRepeaterHz =
    state.repeaterShift === 'plus'
      ? state.vfoAHz + state.repeaterOffsetKHz * 1000
      : state.repeaterShift === 'minus'
        ? state.vfoAHz - state.repeaterOffsetKHz * 1000
        : state.vfoAHz;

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

  const handleApplyCustomOffset = (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(customOffsetInput);
    if (!Number.isNaN(val) && val >= 0) {
      onAction('setRepeaterOffset', { offsetKHz: Math.round(val) });
    }
  };

  const agcLabels = ['OFF', 'FAST', 'MID', 'SLOW', 'AUTO'];
  const attOptions =
    state.model === 'FTX-1'
      ? [
          { val: 0, label: 'OFF' },
          { val: 1, label: 'ATT ON' },
        ]
      : [
          { val: 0, label: 'OFF' },
          { val: 1, label: '6 dB' },
          { val: 2, label: '12 dB' },
          { val: 3, label: '18 dB' },
        ];

  return (
    <section className="bg-[#11161F] border border-[#232C3D] rounded-lg p-5 space-y-5">
      {/* Operating Mode Matrix */}
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="text-xs font-semibold text-slate-300 tracking-wide">
            Operating Mode (VFO-A)
          </h2>
          <span className="text-xs font-mono text-slate-400">
            {state.model === 'FTX-1' ? 'HF/50/144/430 · C4FM Ready' : 'HF/50 MHz All-Mode'}
          </span>
        </div>
        <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5">
          {visibleModes.map((m) => {
            const active = state.modeA === m.code;
            return (
              <button
                key={m.code}
                type="button"
                onClick={() => onAction('setMode', { vfo: 0, mode: m.code })}
                className={`py-2 px-2 text-xs font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* RF Power + Antenna Switch (FTX-1 Optima ANT1/2 or FTDX-3000 ANT1/2/3) + ATU Control */}
      {(() => {
        const hasAntennaSwitch =
          (state.model === 'FTX-1' && state.ftx1HeadType === 'optima') ||
          state.model === 'FTDX-3000';
        const antennaPorts: Array<1 | 2 | 3> =
          state.model === 'FTDX-3000' ? [1, 2, 3] : [1, 2];
        return (
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 pt-4 border-t border-[#1D2534]">
        <div
          className={
            hasAntennaSwitch
              ? 'md:col-span-5'
              : 'md:col-span-7'
          }
        >
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="rf-power-slider" className="text-xs font-semibold text-slate-300">
              RF Transmit Power
            </label>
            <span className="text-sm font-mono font-semibold tabular-nums text-amber-300">
              {state.rfPowerWatts} W
              <span className="text-xs text-slate-500 ml-1">
                (max {state.maxPowerWatts} W)
              </span>
            </span>
          </div>
          <input
            id="rf-power-slider"
            type="range"
            min={state.minPowerWatts}
            max={state.maxPowerWatts}
            step={1}
            value={Math.min(state.maxPowerWatts, state.rfPowerWatts)}
            onChange={(e) => onAction('setPower', { watts: Number(e.target.value) })}
            className="w-full rig-slider amber"
          />
          <div className="flex justify-between mt-1 text-[10px] font-mono text-slate-500">
            <span>{state.minPowerWatts} W</span>
            <span>{Math.round(state.maxPowerWatts * 0.25)} W</span>
            <span>{Math.round(state.maxPowerWatts * 0.5)} W</span>
            <span>{Math.round(state.maxPowerWatts * 0.75)} W</span>
            <span>{state.maxPowerWatts} W</span>
          </div>
        </div>

        {hasAntennaSwitch && (
          <div className="md:col-span-3 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-300">HF Antenna</span>
              <span className="text-xs font-mono font-medium text-sky-300">
                ANT {state.antennaPort}
              </span>
            </div>
            <div className={`grid gap-1.5 ${antennaPorts.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
              {antennaPorts.map((port) => {
                const active = state.antennaPort === port;
                return (
                  <button
                    key={port}
                    type="button"
                    onClick={() => onAction('setAntenna', { port })}
                    className={`py-2 px-1.5 text-xs font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                        : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                    }`}
                  >
                    ANT {port}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div
          className={`${
            hasAntennaSwitch
              ? 'md:col-span-4'
              : 'md:col-span-5'
          } flex flex-col justify-between`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-300">Antenna Tuner (ATU)</span>
            <span
              className={`text-xs font-mono font-medium ${
                state.atuState === 'tuning'
                  ? 'text-amber-300'
                  : state.atuState === 'on'
                    ? 'text-emerald-400'
                    : 'text-slate-400'
              }`}
            >
              {state.atuState === 'tuning'
                ? 'TUNING...'
                : state.atuState === 'on'
                  ? 'INLINE'
                  : 'BYPASS'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() =>
                onAction('setAtu', { mode: state.atuState === 'off' ? 'on' : 'off' })
              }
              className={`col-span-1 py-2 px-2 text-xs font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                state.atuState === 'on' || state.atuState === 'tuning'
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                  : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
              }`}
            >
              {state.atuState === 'off' ? 'ATU Off' : 'ATU On'}
            </button>
            <button
              type="button"
              onClick={() =>
                onAction('setAtu', { mode: state.atuState === 'tuning' ? 'off' : 'tune' })
              }
              className={`col-span-2 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                state.atuState === 'tuning'
                  ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                  : 'bg-[#161C27] hover:bg-amber-500/15 border-[#242E40] hover:border-amber-400/60 text-amber-300'
              }`}
            >
              <Zap className={`w-3.5 h-3.5 ${state.atuState === 'tuning' ? 'animate-pulse' : ''}`} />
              {state.atuState === 'tuning' ? 'Stop Tune' : 'ATU Tune'}
            </button>
          </div>
        </div>
      </div>
        );
      })()}

      {/* VHF / UHF / 10m / 6m Repeater Shift, Offset & CTCSS/DCS Tone Squelch */}
      <div className="pt-4 border-t border-[#1D2534] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Repeat className="w-3.5 h-3.5 text-sky-400" />
            <h3 className="text-xs font-semibold text-slate-300">
              FM Repeater Shift &amp; CTCSS / DCS Tone Squelch
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            {repeaterBand ? (
              <span className="text-slate-400">
                {repeaterBand.label} · Std {repeaterBand.defaultOffsetKHz} kHz
              </span>
            ) : (
              <span className="text-slate-500">
                Repeater offsets apply on 10m, 6m{state.model === 'FTX-1' ? ', 2m, 70cm' : ''}
              </span>
            )}
            {!isFmFamily && (
              <button
                type="button"
                onClick={() => onAction('setMode', { vfo: 0, mode: '4' })}
                className="px-2 py-0.5 text-[11px] font-mono rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#242E40] text-sky-300 cursor-pointer"
              >
                Switch to FM
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          {/* Repeater Shift & Offset */}
          <div className="md:col-span-6 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400 font-medium">Repeater Shift (OS;)</span>
              <span className="font-mono tabular-nums text-amber-300">
                {state.repeaterShift === 'simplex'
                  ? 'Simplex'
                  : `TX ${(txRepeaterHz / 1_000_000).toFixed(4)} MHz (${
                      state.repeaterShift === 'plus' ? '+' : '-'
                    }${state.repeaterOffsetKHz} kHz)`}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'simplex', label: 'Simplex' },
                  { id: 'minus', label: 'Minus (-)' },
                  { id: 'plus', label: 'Plus (+)' },
                ] as Array<{ id: RepeaterShift; label: string }>
              ).map((opt) => {
                const active = state.repeaterShift === opt.id;
                return (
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
                    className={`py-1.5 px-2 text-xs font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? opt.id === 'simplex'
                          ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                          : 'bg-amber-500/20 border-amber-400 text-amber-300'
                        : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleApplyCustomOffset} className="flex items-center gap-2">
              <span className="text-xs text-slate-400 whitespace-nowrap">Offset (kHz)</span>
              <input
                type="number"
                min={0}
                max={repeaterBand?.maxOffsetKHz ?? 10000}
                step={repeaterBand?.stepKHz ?? 10}
                disabled={!repeaterBand}
                value={customOffsetInput}
                onChange={(e) => setCustomOffsetInput(e.target.value)}
                className="w-24 px-2 py-1 text-xs font-mono tabular-nums bg-[#0A0D12] border border-[#263247] rounded text-slate-100 focus:outline-none focus:border-sky-400 disabled:opacity-40"
              />
              <button
                type="submit"
                disabled={!repeaterBand}
                className="px-2.5 py-1 text-[11px] font-mono font-semibold rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#242E40] text-slate-200 whitespace-nowrap cursor-pointer disabled:opacity-40"
              >
                Set
              </button>
              {repeaterBand && (
                <button
                  type="button"
                  onClick={() =>
                    onAction('setRepeaterOffset', { offsetKHz: repeaterBand.defaultOffsetKHz })
                  }
                  className="px-2 py-1 text-[11px] font-mono rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#242E40] text-sky-300 whitespace-nowrap cursor-pointer"
                  title={`Apply standard ${repeaterBand.label} offset`}
                >
                  Std {repeaterBand.defaultOffsetKHz}k
                </button>
              )}
            </form>
          </div>

          {/* CTCSS / DCS Tone Squelch */}
          <div className="md:col-span-6 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400 font-medium">Tone Squelch (CT; / CN;)</span>
              <span className="font-mono tabular-nums text-emerald-400">
                {state.toneMode === 'off'
                  ? 'Tone OFF'
                  : state.toneMode === 'dcs'
                    ? `DCS D${DCS_CODES[state.dcsIndex] ?? '023'}`
                    : `${state.toneMode === 'tsq' ? 'TSQ' : 'ENC'} ${
                        CTCSS_TONES[state.ctcssIndex] ?? '88.5'
                      } Hz`}
              </span>
            </div>

            <div
              className={`grid gap-1.5 ${
                toneModeOptions.length === 4 ? 'grid-cols-4' : 'grid-cols-3'
              }`}
            >
              {toneModeOptions.map((opt) => {
                const active = state.toneMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onAction('setToneMode', { mode: opt.id })}
                    className={`py-1.5 px-1.5 text-[11px] font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? opt.id === 'off'
                          ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                          : 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className={`grid gap-2 ${state.model === 'FTX-1' ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <label className="flex items-center gap-2 text-xs">
                <span className="text-slate-400 whitespace-nowrap">CTCSS</span>
                <select
                  aria-label="CTCSS Tone Frequency"
                  value={state.ctcssIndex}
                  onChange={(e) => onAction('setCtcssIndex', { index: Number(e.target.value) })}
                  className="flex-1 min-w-0 px-2 py-1 text-xs font-mono tabular-nums bg-[#0A0D12] border border-[#263247] rounded text-slate-100 focus:outline-none focus:border-sky-400 cursor-pointer"
                >
                  {CTCSS_TONES.map((hz, idx) => (
                    <option key={hz} value={idx}>
                      {hz} Hz ({String(idx).padStart(2, '0')})
                    </option>
                  ))}
                </select>
              </label>

              {state.model === 'FTX-1' && (
                <label className="flex items-center gap-2 text-xs">
                  <span className="text-slate-400 whitespace-nowrap">DCS</span>
                  <select
                    aria-label="DCS Code"
                    value={state.dcsIndex}
                    onChange={(e) => onAction('setDcsIndex', { index: Number(e.target.value) })}
                    className="flex-1 min-w-0 px-2 py-1 text-xs font-mono tabular-nums bg-[#0A0D12] border border-[#263247] rounded text-slate-100 focus:outline-none focus:border-sky-400 cursor-pointer"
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
        </div>
      </div>

      {/* Roofing / DSP Filter Width + IF Shift */}
      <div className="pt-4 border-t border-[#1D2534] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400" />
            <h3 className="text-xs font-semibold text-slate-300">
              DSP Filter Width &amp; IF Shift
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onAction('setNarrow', { enabled: !state.narrow })}
              className={`px-2.5 py-1 text-xs font-mono font-semibold rounded border transition-colors cursor-pointer ${
                state.narrow
                  ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                  : 'bg-[#161C27] border-[#242E40] text-slate-300 hover:bg-[#1E2736]'
              }`}
            >
              NAR {state.narrow ? 'ON' : 'OFF'}
            </button>
            <span className="text-xs font-mono text-sky-300 font-semibold">
              {state.filterWidthLabel}
            </span>
          </div>
        </div>

        {!fixedFilterMode ? (
          <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
            {filterSteps.map((step) => {
              const active = state.filterWidthCode === step.code;
              return (
                <button
                  key={step.code}
                  type="button"
                  onClick={() => onAction('setFilterWidth', { code: step.code })}
                  className={`py-1.5 px-1.5 text-[11px] font-mono rounded border transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                      : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                  }`}
                >
                  {step.label}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs font-mono text-slate-400">
            Fixed passband width active for current FM/AM/C4FM mode ({state.filterWidthLabel}).
          </p>
        )}

        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-400 whitespace-nowrap w-16">IF Shift</span>
          <input
            type="range"
            min={-1200}
            max={1200}
            step={20}
            value={state.ifShiftHz}
            onChange={(e) => onAction('setIfShift', { hz: Number(e.target.value) })}
            className="flex-1 rig-slider"
          />
          <span className="text-xs font-mono tabular-nums text-slate-200 w-20 text-right">
            {state.ifShiftHz >= 0 ? `+${state.ifShiftHz}` : state.ifShiftHz} Hz
          </span>
          <button
            type="button"
            onClick={() => onAction('setIfShift', { hz: 0 })}
            className="px-2 py-1 text-[11px] font-mono rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#242E40] text-slate-300 cursor-pointer"
          >
            Zero
          </button>
        </div>
      </div>

      {/* Notch & DNR & Noise Blanker */}
      <div className="pt-4 border-t border-[#1D2534] grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300">Notch Filters</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onAction('setAutoNotch', { enabled: !state.autoNotch })}
                className={`px-2.5 py-1 text-xs font-mono font-semibold rounded border transition-colors cursor-pointer ${
                  state.autoNotch
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                }`}
              >
                DNF Auto
              </button>
              <button
                type="button"
                onClick={() => onAction('setManualNotch', { enabled: !state.manualNotch })}
                className={`px-2.5 py-1 text-xs font-mono font-semibold rounded border transition-colors cursor-pointer ${
                  state.manualNotch
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                }`}
              >
                Manual Notch
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400 whitespace-nowrap w-20">Notch Freq</span>
            <input
              type="range"
              min={100}
              max={3200}
              step={20}
              disabled={!state.manualNotch}
              value={state.manualNotchHz}
              onChange={(e) => onAction('setManualNotchHz', { hz: Number(e.target.value) })}
              className="flex-1 rig-slider amber disabled:opacity-40"
            />
            <span className="text-xs font-mono tabular-nums text-slate-200 w-16 text-right">
              {state.manualNotchHz} Hz
            </span>
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300">Noise Reduction &amp; Blanker</span>
            <button
              type="button"
              onClick={() => onAction('setDnr', { level: state.dnrLevel > 0 ? 0 : 3 })}
              className={`px-2.5 py-1 text-xs font-mono font-semibold rounded border transition-colors cursor-pointer ${
                state.dnrLevel > 0
                  ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                  : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
              }`}
            >
              DNR {state.dnrLevel > 0 ? `LVL ${state.dnrLevel}` : 'OFF'}
            </button>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400 whitespace-nowrap w-14">DNR</span>
            <input
              type="range"
              min={0}
              max={state.dnrMax}
              step={1}
              value={state.dnrLevel}
              onChange={(e) => onAction('setDnr', { level: Number(e.target.value) })}
              className="flex-1 rig-slider"
            />
            <span className="text-xs font-mono tabular-nums text-slate-200 w-10 text-right">
              {state.dnrLevel === 0 ? 'OFF' : state.dnrLevel}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400 whitespace-nowrap w-14">NB</span>
            <input
              type="range"
              min={0}
              max={10}
              step={1}
              value={state.nbLevel}
              onChange={(e) => onAction('setNb', { level: Number(e.target.value) })}
              className="flex-1 rig-slider"
            />
            <span className="text-xs font-mono tabular-nums text-slate-200 w-10 text-right">
              {state.nbLevel === 0 ? 'OFF' : state.nbLevel}
            </span>
          </div>
        </div>
      </div>

      {/* Front-End RF Controls: Preamp/IPO, Attenuator, AGC */}
      <div className="pt-4 border-t border-[#1D2534] grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 mb-2">
            <Radio className="w-3.5 h-3.5 text-sky-400" />
            Preamp / IPO
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(['IPO', 'AMP1', 'AMP2'] as const).map((label, idx) => (
              <button
                key={label}
                type="button"
                onClick={() => onAction('setPreamp', { value: idx })}
                className={`py-1.5 text-xs font-mono font-semibold rounded border transition-colors cursor-pointer ${
                  state.preamp === idx
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-300 mb-2">RF Attenuator</div>
          <div className={`grid gap-1 ${attOptions.length === 2 ? 'grid-cols-2' : 'grid-cols-4'}`}>
            {attOptions.map((opt) => (
              <button
                key={opt.val}
                type="button"
                onClick={() => onAction('setAttenuator', { value: opt.val })}
                className={`py-1.5 text-xs font-mono font-semibold rounded border transition-colors cursor-pointer ${
                  state.attenuator === opt.val
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-300 mb-2">AGC Decay</div>
          <div className="grid grid-cols-5 gap-1">
            {agcLabels.map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                onClick={() => onAction('setAgc', { value: idx })}
                className={`py-1.5 text-[11px] font-mono font-semibold rounded border transition-colors cursor-pointer ${
                  state.agcMode === idx
                    ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                    : 'bg-[#161C27] hover:bg-[#1E2736] border-[#242E40] text-slate-300'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
