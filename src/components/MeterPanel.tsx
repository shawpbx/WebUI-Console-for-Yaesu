import React, { useEffect, useRef } from 'react';
import type { RadioState } from '../types';

interface MeterPanelProps {
  state: RadioState;
  analyser: AnalyserNode | null;
}

const SEGMENTS = 28;

function formatSMeterUnit(raw: number): string {
  if (raw <= 130) {
    const s = Math.max(1, Math.min(9, Math.round((raw / 130) * 9)));
    return `S${s}`;
  }
  const over = Math.round(((raw - 130) / 125) * 60);
  return `S9+${over} dB`;
}

export const MeterPanel: React.FC<MeterPanelProps> = ({ state, analyser }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const peakRef = useRef(0);

  if (state.sMeterRaw > peakRef.current) {
    peakRef.current = state.sMeterRaw;
  } else {
    peakRef.current = Math.max(state.sMeterRaw, peakRef.current - 4);
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const freqData = new Uint8Array(analyser ? analyser.frequencyBinCount : 128);

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#090D14';
      ctx.fillRect(0, 0, w, h);

      // Graticule grid
      ctx.strokeStyle = '#182130';
      ctx.lineWidth = 1;
      for (let gx = 1; gx < 6; gx++) {
        const x = Math.round((w / 6) * gx) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let gy = 1; gy < 4; gy++) {
        const y = Math.round((h / 4) * gy) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Passband filter shading
      const bwNorm = Math.min(0.82, Math.max(0.14, (state.filterWidthCode || 13) / 24));
      const shiftNorm = (state.ifShiftHz / 1200) * 0.14;
      const passStart = w * Math.max(0.04, 0.12 + shiftNorm);
      const passW = w * bwNorm;
      ctx.fillStyle = state.txActive ? 'rgba(239, 68, 68, 0.08)' : 'rgba(56, 189, 248, 0.07)';
      ctx.fillRect(passStart, 0, passW, h);

      // Manual notch marker
      if (state.manualNotch) {
        const notchX = (state.manualNotchHz / 3400) * w;
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.7)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(notchX, 0);
        ctx.lineTo(notchX, h);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (analyser && state.audioActive) {
        analyser.getByteFrequencyData(freqData);
        const usableBins = Math.min(freqData.length, 96);
        ctx.beginPath();
        for (let i = 0; i < usableBins; i++) {
          const x = (i / (usableBins - 1)) * w;
          const v = freqData[i] / 255;
          const y = h - Math.max(2, v * (h - 8));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = state.txActive ? '#F87171' : '#38BDF8';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fillStyle = state.txActive ? 'rgba(248, 113, 113, 0.14)' : 'rgba(56, 189, 248, 0.14)';
        ctx.fill();
      } else {
        // Subtle idle noise baseline calibrated to S-meter reading
        const baseLevel = Math.max(0.06, (state.sMeterRaw / 255) * 0.42);
        const t = Date.now() / 180;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 4) {
          const n =
            Math.sin(x * 0.09 + t) * 0.25 +
            Math.cos(x * 0.21 - t * 1.4) * 0.18 +
            0.55;
          const inPass = x >= passStart && x <= passStart + passW ? 1 : 0.28;
          const y = h - 4 - baseLevel * n * inPass * (h - 14);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [analyser, state.audioActive, state.filterWidthCode, state.ifShiftHz, state.manualNotch, state.manualNotchHz, state.sMeterRaw, state.txActive]);

  const sLit = Math.round((state.sMeterRaw / 255) * SEGMENTS);
  const sPeakSeg = Math.round((peakRef.current / 255) * SEGMENTS);
  const poLit = Math.round((state.poMeterRaw / 255) * SEGMENTS);
  const swrLit = Math.round((state.swrRaw / 255) * SEGMENTS);
  const alcLit = Math.round((state.alcRaw / 255) * 16);

  return (
    <section className="bg-[#11161F] border border-[#232C3D] rounded-lg p-5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Segmented Telemetry Bar Graphs */}
        <div className="lg:col-span-7 flex flex-col justify-between space-y-4">
          {/* S-Meter */}
          <div>
            <div className="flex items-baseline justify-between mb-1.5 font-mono text-xs">
              <span className="text-slate-300 font-semibold">S-METER</span>
              <span className="tabular-nums text-sky-300 font-semibold">
                {state.txActive ? 'TX MUTED' : `${formatSMeterUnit(state.sMeterRaw)} · ${state.sMeterDbm} dBm`}
              </span>
            </div>
            <div className="grid grid-cols-28 gap-[3px] h-4">
              {Array.from({ length: SEGMENTS }).map((_, i) => {
                const isOverS9 = i >= 15;
                const active = !state.txActive && i < sLit;
                const isPeak = !state.txActive && i === sPeakSeg && sPeakSeg > 0;
                const colorClass = active || isPeak
                  ? isOverS9
                    ? 'bg-amber-400'
                    : 'bg-sky-400'
                  : 'bg-[#19212F]';
                return <div key={i} className={`rounded-[1px] ${colorClass}`} />;
              })}
            </div>
            <div className="flex justify-between mt-1 text-[10px] font-mono text-slate-500">
              <span>S1</span>
              <span>3</span>
              <span>5</span>
              <span>7</span>
              <span className="text-sky-400/80">9</span>
              <span className="text-amber-400/80">+20</span>
              <span className="text-amber-400/80">+40</span>
              <span className="text-rose-400/80">+60</span>
            </div>
          </div>

          {/* RF Power Output */}
          <div>
            <div className="flex items-baseline justify-between mb-1.5 font-mono text-xs">
              <span className="text-slate-300 font-semibold">RF POWER (PO)</span>
              <span className="tabular-nums text-emerald-300 font-semibold">
                {state.poWatts} W / {state.maxPowerWatts} W
              </span>
            </div>
            <div className="grid grid-cols-28 gap-[3px] h-3.5">
              {Array.from({ length: SEGMENTS }).map((_, i) => {
                const active = i < poLit;
                const high = i >= 22;
                return (
                  <div
                    key={i}
                    className={`rounded-[1px] ${
                      active ? (high ? 'bg-amber-400' : 'bg-emerald-400') : 'bg-[#19212F]'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* SWR + ALC + VDD Row */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-end">
            <div className="sm:col-span-7">
              <div className="flex items-baseline justify-between mb-1.5 font-mono text-xs">
                <span className="text-slate-300 font-semibold">SWR</span>
                <span
                  className={`tabular-nums font-semibold ${
                    state.hiSwr ? 'text-rose-400' : 'text-slate-200'
                  }`}
                >
                  {state.txActive ? `${state.swrRatio.toFixed(2)} : 1` : '1.00 : 1'}
                  {state.hiSwr ? ' · HIGH SWR' : ''}
                </span>
              </div>
              <div className="grid grid-cols-28 gap-[3px] h-3">
                {Array.from({ length: SEGMENTS }).map((_, i) => {
                  const active = i < swrLit;
                  const danger = i >= 18;
                  const warn = i >= 12 && i < 18;
                  return (
                    <div
                      key={i}
                      className={`rounded-[1px] ${
                        active
                          ? danger
                            ? 'bg-rose-500'
                            : warn
                              ? 'bg-amber-400'
                              : 'bg-emerald-400'
                          : 'bg-[#19212F]'
                      }`}
                    />
                  );
                })}
              </div>
              <div className="flex justify-between mt-1 text-[10px] font-mono text-slate-500">
                <span>1.0</span>
                <span>1.5</span>
                <span>2.0</span>
                <span className="text-rose-400">3.0</span>
                <span className="text-rose-400">∞</span>
              </div>
            </div>

            <div className="sm:col-span-5 flex items-center justify-between gap-3 bg-[#0B0F17] border border-[#1E2838] rounded px-3 py-2">
              <div className="flex-1">
                <div className="text-[10px] font-mono text-slate-400 mb-1">ALC</div>
                <div className="grid grid-cols-16 gap-[2px] h-2">
                  {Array.from({ length: 16 }).map((_, i) => (
                    <div
                      key={i}
                      className={`rounded-[1px] ${
                        i < alcLit
                          ? i >= 12
                            ? 'bg-rose-400'
                            : 'bg-sky-400'
                          : 'bg-[#19212F]'
                      }`}
                    />
                  ))}
                </div>
              </div>
              <div className="text-right font-mono pl-2 border-l border-[#1E2838]">
                <div className="text-[10px] text-slate-400">VDD</div>
                <div className="text-xs font-semibold tabular-nums text-slate-200">
                  {state.vddVolts.toFixed(1)} V
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* AF Passband Spectrum Scope */}
        <div className="lg:col-span-5 bg-[#090D14] border border-[#1E2838] rounded p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs font-mono mb-2">
            <span className="text-slate-300 font-semibold">AF-FFT PASSBAND</span>
            <span className="text-slate-400">
              {state.audioActive ? `${state.sampleRate / 1000} kHz Live` : 'Standby'} · BW {state.filterWidthLabel}
            </span>
          </div>
          <canvas
            ref={canvasRef}
            width={420}
            height={118}
            className="w-full h-[118px] rounded border border-[#172030]"
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-500 mt-1.5">
            <span>0 Hz</span>
            <span>800 Hz</span>
            <span>1.6 kHz</span>
            <span>2.4 kHz</span>
            <span>3.2 kHz</span>
          </div>
        </div>
      </div>
    </section>
  );
};
