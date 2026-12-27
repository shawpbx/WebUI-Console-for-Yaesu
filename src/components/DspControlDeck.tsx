import React from 'react';
import { Radio, SlidersHorizontal, Zap } from 'lucide-react';
import {
  CW_DATA_FILTER_STEPS,
  MODE_OPTIONS,
  SSB_FILTER_STEPS,
  type RadioState,
} from '../types';

interface DspControlDeckProps {
  state: RadioState;
  onAction: (action: string, payload?: Record<string, unknown>) => void;
}

export const DspControlDeck: React.FC<DspControlDeckProps> = ({ state, onAction }) => {
  const visibleModes = MODE_OPTIONS.filter((m) => !m.ftx1Only || state.model === 'FTX-1');
  const isSsb = state.modeA === '1' || state.modeA === '2';
  const filterSteps = isSsb ? SSB_FILTER_STEPS : CW_DATA_FILTER_STEPS;
  const fixedFilterMode = ['4', '5', 'A', 'B', 'D', 'F', 'H', 'I'].includes(state.modeA);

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

      {/* RF Power + Optima Antenna Switch + ATU Control */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 pt-4 border-t border-[#1D2534]">
        <div
          className={
            state.model === 'FTX-1' && state.ftx1HeadType === 'optima'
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

        {state.model === 'FTX-1' && state.ftx1HeadType === 'optima' && (
          <div className="md:col-span-3 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-300">HF Antenna</span>
              <span className="text-xs font-mono font-medium text-sky-300">
                ANT {state.antennaPort}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {([1, 2] as const).map((port) => {
                const active = state.antennaPort === port;
                return (
                  <button
                    key={port}
                    type="button"
                    onClick={() => onAction('setAntenna', { port })}
                    className={`py-2 px-2 text-xs font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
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
            state.model === 'FTX-1' && state.ftx1HeadType === 'optima'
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
