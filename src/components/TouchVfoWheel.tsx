import React, { useEffect, useRef, useState } from 'react';
import { Lock, Minus, Plus, Unlock } from 'lucide-react';

interface TouchVfoWheelProps {
  frequencyHz: number;
  minHz?: number;
  maxHz: number;
  stepHz: number;
  locked: boolean;
  txActive: boolean;
  onTune: (newHz: number) => void;
  onToggleLock: () => void;
}

const DEGREES_PER_STEP = 14; // ~26 tactile detents per revolution
const TICK_COUNT = 60;

export const TouchVfoWheel: React.FC<TouchVfoWheelProps> = ({
  frequencyHz,
  minHz = 30_000,
  maxHz,
  stepHz,
  locked,
  txActive,
  onTune,
  onToggleLock,
}) => {
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const [angleDeg, setAngleDeg] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [lastDir, setLastDir] = useState<'cw' | 'ccw' | null>(null);

  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number | null;
    lastAngleRad: number;
    accumDeg: number;
  }>({
    active: false,
    pointerId: null,
    lastAngleRad: 0,
    accumDeg: 0,
  });

  const latestRef = useRef({ frequencyHz, minHz, maxHz, stepHz, locked, onTune });
  latestRef.current = { frequencyHz, minHz, maxHz, stepHz, locked, onTune };

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerStep = (steps: number) => {
    const { frequencyHz: cur, minHz: lo, maxHz: hi, stepHz: step, locked: isLocked, onTune: tune } =
      latestRef.current;
    if (isLocked || steps === 0) return;

    const next = Math.max(lo, Math.min(hi, Math.round(cur + steps * step)));
    if (next !== cur) {
      tune(next);
    }
    setLastDir(steps > 0 ? 'cw' : 'ccw');
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => setLastDir(null), 180);
  };

  // Native non-passive wheel listener so mouse/trackpad scroll also spins the dial cleanly
  useEffect(() => {
    const el = wheelRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (latestRef.current.locked || e.deltaY === 0) return;
      const dir = e.deltaY < 0 ? 1 : -1;
      setAngleDeg((prev) => prev + dir * DEGREES_PER_STEP);
      triggerStep(dir);
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, []);

  const getPointerAngleRad = (clientX: number, clientY: number): number => {
    const el = wheelRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return Math.atan2(clientY - cy, clientX - cx);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (locked) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      lastAngleRad: getPointerAngleRad(e.clientX, e.clientY),
      accumDeg: 0,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    e.preventDefault();

    const currentRad = getPointerAngleRad(e.clientX, e.clientY);
    let deltaRad = currentRad - st.lastAngleRad;
    // Unwrap across +/- PI seam
    if (deltaRad > Math.PI) deltaRad -= 2 * Math.PI;
    if (deltaRad < -Math.PI) deltaRad += 2 * Math.PI;

    st.lastAngleRad = currentRad;
    const deltaDeg = (deltaRad * 180) / Math.PI;
    if (Math.abs(deltaDeg) < 0.05) return;

    setAngleDeg((prev) => prev + deltaDeg);
    st.accumDeg += deltaDeg;

    const wholeSteps =
      st.accumDeg > 0
        ? Math.floor(st.accumDeg / DEGREES_PER_STEP)
        : Math.ceil(st.accumDeg / DEGREES_PER_STEP);

    if (wholeSteps !== 0) {
      st.accumDeg -= wholeSteps * DEGREES_PER_STEP;
      triggerStep(wholeSteps);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current.pointerId === e.pointerId) {
      dragStateRef.current.active = false;
      dragStateRef.current.pointerId = null;
      setDragging(false);
    }
  };

  const stepLabel =
    stepHz >= 1_000_000
      ? `${stepHz / 1_000_000} MHz`
      : stepHz >= 1000
        ? `${stepHz / 1000} kHz`
        : `${stepHz} Hz`;

  const ringAccent = locked
    ? '#F59E0B'
    : txActive
      ? '#FB7185'
      : lastDir === 'cw'
        ? '#38BDF8'
        : lastDir === 'ccw'
          ? '#FBBF24'
          : dragging
            ? '#38BDF8'
            : '#2B3A52';

  return (
    <div className="relative flex items-center justify-center select-none w-full">
      {/* Left Fine Step Down */}
      <button
        type="button"
        disabled={locked}
        onClick={() => {
          setAngleDeg((prev) => prev - DEGREES_PER_STEP);
          triggerStep(-1);
        }}
        aria-label={`Tune down ${stepLabel}`}
        className="absolute left-0 top-1/2 -translate-y-1/2 w-11 h-16 rounded-lg bg-[#141B26] hover:bg-[#1D2737] active:bg-sky-500/20 border border-[#263348] text-slate-200 flex flex-col items-center justify-center gap-0.5 disabled:opacity-40 cursor-pointer z-10"
      >
        <Minus className="w-5 h-5 text-amber-300" />
        <span className="text-[10px] font-mono text-slate-400">DN</span>
      </button>

      {/* Main Rotary Capacitive VFO Dial */}
      <div
        ref={wheelRef}
        role="slider"
        tabIndex={0}
        aria-label="Touch VFO Tuning Wheel"
        aria-valuemin={minHz}
        aria-valuemax={maxHz}
        aria-valuenow={frequencyHz}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            setAngleDeg((prev) => prev + DEGREES_PER_STEP);
            triggerStep(1);
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            setAngleDeg((prev) => prev - DEGREES_PER_STEP);
            triggerStep(-1);
          }
        }}
        className={`relative w-[228px] h-[228px] sm:w-[244px] sm:h-[244px] rounded-full touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
          locked ? 'cursor-not-allowed opacity-75' : dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <svg viewBox="0 0 260 260" className="w-full h-full drop-shadow-sm">
          <defs>
            <radialGradient id="vfo-bezel" cx="50%" cy="40%" r="60%">
              <stop offset="0%" stopColor="#1E2736" />
              <stop offset="70%" stopColor="#101620" />
              <stop offset="100%" stopColor="#090D14" />
            </radialGradient>
            <radialGradient id="vfo-face" cx="45%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#232E40" />
              <stop offset="55%" stopColor="#131924" />
              <stop offset="100%" stopColor="#0C1018" />
            </radialGradient>
            <radialGradient id="vfo-dimple" cx="35%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#080B10" />
              <stop offset="75%" stopColor="#151E2C" />
              <stop offset="100%" stopColor="#2C3B53" />
            </radialGradient>
          </defs>

          {/* Outer Machined Bezel */}
          <circle
            cx="130"
            cy="130"
            r="125"
            fill="url(#vfo-bezel)"
            stroke={ringAccent}
            strokeWidth="2.5"
          />

          {/* Rotating Knurled Tick Ring + Finger Dimple */}
          <g transform={`rotate(${angleDeg} 130 130)`}>
            {Array.from({ length: TICK_COUNT }).map((_, i) => {
              const deg = (i * 360) / TICK_COUNT;
              const isMajor = i % 5 === 0;
              return (
                <line
                  key={i}
                  x1="130"
                  y1={isMajor ? 10 : 14}
                  x2="130"
                  y2={isMajor ? 24 : 22}
                  stroke={isMajor ? '#64748B' : '#2E3B4E'}
                  strokeWidth={isMajor ? 2 : 1.2}
                  transform={`rotate(${deg} 130 130)`}
                />
              );
            })}

            {/* Inner Brushed Dial Face */}
            <circle
              cx="130"
              cy="130"
              r="98"
              fill="url(#vfo-face)"
              stroke="#243043"
              strokeWidth="1.5"
            />

            {/* Subtle Concentric Machined Groove */}
            <circle
              cx="130"
              cy="130"
              r="84"
              fill="none"
              stroke="#1C2636"
              strokeWidth="1"
              strokeDasharray="3 3"
            />

            {/* Recessed Finger Dimple */}
            <circle
              cx="130"
              cy="56"
              r="21"
              fill="url(#vfo-dimple)"
              stroke={dragging ? '#38BDF8' : '#33445E'}
              strokeWidth="2"
            />
            <circle cx="130" cy="56" r="6" fill={dragging ? '#38BDF8' : '#475569'} opacity="0.65" />
          </g>

          {/* Static Center Hub */}
          <circle
            cx="130"
            cy="130"
            r="38"
            fill="#0B0F17"
            stroke="#222E40"
            strokeWidth="1.5"
          />
        </svg>

        {/* Center Hub Readout & Lock Button */}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleLock();
          }}
          title={locked ? 'Unlock VFO Dial' : 'Lock VFO Dial'}
          className="absolute inset-0 m-auto w-[72px] h-[72px] rounded-full flex flex-col items-center justify-center gap-0.5 text-center cursor-pointer"
        >
          {locked ? (
            <Lock className="w-4 h-4 text-amber-400" />
          ) : (
            <Unlock className="w-3.5 h-3.5 text-sky-400" />
          )}
          <span
            className={`text-[10px] font-mono font-semibold leading-none ${
              locked ? 'text-amber-300' : 'text-slate-200'
            }`}
          >
            {locked ? 'LOCKED' : stepLabel}
          </span>
          <span className="text-[9px] font-mono text-slate-500 leading-none">
            {locked ? 'TAP' : 'VFO'}
          </span>
        </button>
      </div>

      {/* Right Fine Step Up */}
      <button
        type="button"
        disabled={locked}
        onClick={() => {
          setAngleDeg((prev) => prev + DEGREES_PER_STEP);
          triggerStep(1);
        }}
        aria-label={`Tune up ${stepLabel}`}
        className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-16 rounded-lg bg-[#141B26] hover:bg-[#1D2737] active:bg-sky-500/20 border border-[#263348] text-slate-200 flex flex-col items-center justify-center gap-0.5 disabled:opacity-40 cursor-pointer z-10"
      >
        <Plus className="w-5 h-5 text-sky-300" />
        <span className="text-[10px] font-mono text-slate-400">UP</span>
      </button>
    </div>
  );
};
