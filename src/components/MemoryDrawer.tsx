import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Save,
  Search,
  Square,
  X,
} from 'lucide-react';
import {
  CTCSS_TONES,
  DCS_CODES,
  MODE_NAME_MAP,
  type MemoryChannel,
  type RadioState,
} from '../types';

interface MemoryDrawerProps {
  open: boolean;
  state: RadioState;
  memories: MemoryChannel[];
  onClose: () => void;
  onAction: (action: string, payload?: Record<string, unknown>) => void;
}

const SCAN_BANKS: Array<{ label: string; start: number; end: number }> = [
  { label: '1–25', start: 1, end: 25 },
  { label: '26–50', start: 26, end: 50 },
  { label: '51–75', start: 51, end: 75 },
  { label: '76–99', start: 76, end: 99 },
  { label: 'All 1–99', start: 1, end: 99 },
];

function formatMhz(hz: number): string {
  const mhz = (hz / 1_000_000).toFixed(6);
  return `${mhz.slice(0, -3)}.${mhz.slice(-3)}`;
}

function formatShiftLabel(shift: MemoryChannel['shift']): string {
  if (shift === 'plus') return '+';
  if (shift === 'minus') return '-';
  return 'SIMP';
}

function formatToneLabel(tone: MemoryChannel['toneMode']): string {
  if (tone === 'enc') return 'ENC';
  if (tone === 'tsq') return 'TSQ';
  if (tone === 'dcs') return 'DCS';
  return 'OFF';
}

export const MemoryDrawer: React.FC<MemoryDrawerProps> = ({
  open,
  state,
  memories,
  onClose,
  onAction,
}) => {
  const [search, setSearch] = useState('');
  const [showWriteForm, setShowWriteForm] = useState(false);
  const [writeSlot, setWriteSlot] = useState<number>(state.memoryChannel || 1);
  const [writeTag, setWriteTag] = useState('');
  const [writeNotice, setWriteNotice] = useState<string | null>(null);
  const [hasAutoScanned, setHasAutoScanned] = useState(false);

  // Trigger an initial fast Ch 1-25 read on first open if cache is empty
  useEffect(() => {
    if (open && !hasAutoScanned && memories.length === 0 && state.connected && state.powerOn && !state.memoryScanning) {
      setHasAutoScanned(true);
      onAction('scanMemories', { start: 1, end: 25 });
    }
  }, [open, hasAutoScanned, memories.length, state.connected, state.powerOn, state.memoryScanning, onAction]);

  // Reset auto-scan flag when switching radio profiles
  useEffect(() => {
    setHasAutoScanned(false);
  }, [state.profileId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const filteredMemories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return memories;
    return memories.filter((m) => {
      const chStr = String(m.channel).padStart(2, '0');
      const freqStr = (m.frequencyHz / 1_000_000).toFixed(4);
      const modeStr = (MODE_NAME_MAP[m.mode] || m.mode).toLowerCase();
      return (
        chStr.includes(q) ||
        freqStr.includes(q) ||
        m.tag.toLowerCase().includes(q) ||
        modeStr.includes(q)
      );
    });
  }, [memories, search]);

  if (!open) return null;

  const handleWriteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const slot = Math.max(1, Math.min(99, Math.round(writeSlot || 1)));
    onAction('writeMemory', {
      channel: slot,
      tag: writeTag.trim().slice(0, 12),
      frequencyHz: state.vfoAHz,
      mode: state.modeA,
      shift: state.repeaterShift,
      toneMode: state.toneMode,
    });
    setWriteNotice(`Stored VFO-A to CH ${String(slot).padStart(2, '0')}`);
    setTimeout(() => setWriteNotice(null), 3500);
  };

  const activeToneSummary =
    state.toneMode === 'off'
      ? 'No Tone'
      : state.toneMode === 'dcs'
        ? `DCS ${DCS_CODES[state.dcsIndex] ?? '023'}`
        : `${state.toneMode === 'tsq' ? 'TSQ' : 'ENC'} ${CTCSS_TONES[state.ctcssIndex] ?? '88.5'} Hz`;

  const scanPct =
    state.memoryScanProgress && state.memoryScanProgress.total > 0
      ? Math.round((state.memoryScanProgress.current / state.memoryScanProgress.total) * 100)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Radio Memory Channels"
    >
      <div
        className="w-full max-w-2xl bg-[#0D1118] border-l border-[#232C3D] h-full flex flex-col text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E2736] flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Bookmark className="w-4 h-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Memory Channels ({state.model})
              </h2>
            </div>
            <p className="text-xs font-mono text-slate-400 mt-0.5">
              {state.vfoMemoryMode === 'memory'
                ? `Active: MEM CH ${String(state.memoryChannel).padStart(2, '0')}`
                : 'Active: VFO Mode'}
              {' · '}
              {memories.length} programmed loaded
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onAction('toggleVfoMemory')}
              className={`px-3 py-1.5 text-xs font-mono font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                state.vfoMemoryMode === 'memory'
                  ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                  : 'bg-[#161C27] hover:bg-[#1E2736] border-[#263247] text-slate-200'
              }`}
            >
              {state.vfoMemoryMode === 'memory' ? 'V/M: MEM' : 'V/M: VFO'}
            </button>
            <button
              type="button"
              onClick={() => onAction('stepMemory', { direction: 'down' })}
              title="Previous memory channel (CH1;)"
              className="p-1.5 rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#263247] text-slate-200 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onAction('stepMemory', { direction: 'up' })}
              title="Next memory channel (CH0;)"
              className="p-1.5 rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#263247] text-slate-200 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close memory drawer"
              className="p-1.5 ml-1 rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#263247] text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scan Banks & Write Current VFO Bar */}
        <div className="px-5 py-3.5 border-b border-[#1E2736] bg-[#11161F] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-400 font-medium mr-1">Read Bank:</span>
              {SCAN_BANKS.map((b) => (
                <button
                  key={b.label}
                  type="button"
                  disabled={!state.powerOn || !state.connected}
                  onClick={() => onAction('scanMemories', { start: b.start, end: b.end })}
                  className="px-2.5 py-1 text-[11px] font-mono font-medium rounded bg-[#161C27] hover:bg-[#202A3A] border border-[#242E40] text-slate-200 whitespace-nowrap cursor-pointer disabled:opacity-40"
                >
                  {b.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setShowWriteForm((prev) => !prev);
                setWriteSlot(state.memoryChannel || 1);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                showWriteForm
                  ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                  : 'bg-[#161C27] hover:bg-[#1E2736] border-[#263247] text-sky-300'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              Write VFO to Slot
            </button>
          </div>

          {state.memoryScanning && state.memoryScanProgress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="flex items-center gap-1.5 text-sky-300">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Reading MR;/MT; ({state.memoryScanProgress.current} / {state.memoryScanProgress.total})
                </span>
                <button
                  type="button"
                  onClick={() => onAction('cancelMemoryScan')}
                  className="flex items-center gap-1 text-rose-300 hover:text-rose-200 cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  Stop
                </button>
              </div>
              <div className="h-1.5 bg-[#0A0E15] rounded overflow-hidden">
                <div
                  className="h-full bg-sky-400 transition-all duration-150"
                  style={{ width: `${scanPct}%` }}
                />
              </div>
            </div>
          )}

          {showWriteForm && (
            <form
              onSubmit={handleWriteSubmit}
              className="pt-3 border-t border-[#1D2534] space-y-2.5"
            >
              <div className="text-xs font-mono text-slate-300">
                Source VFO-A: <span className="text-sky-300 font-semibold">{formatMhz(state.vfoAHz)} MHz</span>
                {' · '}
                {MODE_NAME_MAP[state.modeA]}
                {' · '}
                {formatShiftLabel(state.repeaterShift)}
                {' · '}
                {activeToneSummary}
              </div>
              <div className="flex flex-wrap items-end gap-2.5">
                <label className="flex flex-col gap-1 text-[11px] font-mono text-slate-400">
                  <span>Slot (1–99)</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={writeSlot}
                    onChange={(e) => setWriteSlot(Number(e.target.value))}
                    className="w-20 px-2.5 py-1.5 text-xs font-mono bg-[#0A0D12] border border-[#263247] rounded text-slate-100 focus:outline-none focus:border-sky-400"
                  />
                </label>
                <label className="flex-1 min-w-[180px] flex flex-col gap-1 text-[11px] font-mono text-slate-400">
                  <span>Alpha Tag (up to 12 chars · MT;)</span>
                  <input
                    type="text"
                    maxLength={12}
                    value={writeTag}
                    onChange={(e) => setWriteTag(e.target.value)}
                    placeholder="e.g. LOCAL 2M RPT"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0A0D12] border border-[#263247] rounded text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-400"
                  />
                </label>
                <button
                  type="submit"
                  disabled={!state.powerOn || !state.connected}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded bg-sky-500 hover:bg-sky-400 text-slate-950 whitespace-nowrap cursor-pointer disabled:opacity-40"
                >
                  <Save className="w-3.5 h-3.5" />
                  Write (MW;)
                </button>
              </div>
              {writeNotice && (
                <p className="text-xs font-mono text-emerald-400">{writeNotice}</p>
              )}
            </form>
          )}

          {/* Filter Box */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by channel #, frequency, tag, or mode..."
              className="w-full pl-8 pr-3 py-1.5 text-xs font-mono bg-[#0A0D12] border border-[#242E40] rounded text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
          </div>
        </div>

        {/* Channel Table */}
        <div className="flex-1 overflow-y-auto">
          {filteredMemories.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-xs font-mono text-slate-400">
                {state.memoryScanning
                  ? 'Reading programmed channels from radio...'
                  : memories.length === 0
                    ? 'No programmed channels loaded yet. Choose a bank above to read from radio.'
                    : 'No channels match your filter.'}
              </p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-[#11161F] border-b border-[#1E2736] text-[11px] font-mono text-slate-400">
                <tr>
                  <th className="py-2.5 pl-5 pr-2 font-medium w-14">CH</th>
                  <th className="py-2.5 px-2 font-medium">Tag</th>
                  <th className="py-2.5 px-2 font-medium">Frequency (MHz)</th>
                  <th className="py-2.5 px-2 font-medium">Mode</th>
                  <th className="py-2.5 px-2 font-medium">Shift</th>
                  <th className="py-2.5 pl-2 pr-5 font-medium text-right">Tone</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#18202E] text-xs font-mono">
                {filteredMemories.map((m) => {
                  const isActive =
                    state.vfoMemoryMode === 'memory' && state.memoryChannel === m.channel;
                  return (
                    <tr
                      key={m.channel}
                      onClick={() => onAction('recallMemory', { channel: m.channel })}
                      className={`transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-sky-500/15 text-sky-200'
                          : 'hover:bg-[#151C28] text-slate-200'
                      }`}
                    >
                      <td className="py-2.5 pl-5 pr-2 tabular-nums font-semibold">
                        <span className={isActive ? 'text-sky-300' : 'text-slate-400'}>
                          {String(m.channel).padStart(2, '0')}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 truncate max-w-[150px] font-sans font-medium">
                        {m.tag || <span className="text-slate-600 font-mono">—</span>}
                      </td>
                      <td className="py-2.5 px-2 tabular-nums text-sky-300 font-semibold">
                        {formatMhz(m.frequencyHz)}
                      </td>
                      <td className="py-2.5 px-2 text-slate-300">
                        {MODE_NAME_MAP[m.mode] || m.mode}
                      </td>
                      <td className="py-2.5 px-2">
                        <span
                          className={
                            m.shift === 'simplex' ? 'text-slate-500' : 'text-amber-300 font-semibold'
                          }
                        >
                          {formatShiftLabel(m.shift)}
                        </span>
                      </td>
                      <td className="py-2.5 pl-2 pr-5 text-right">
                        <span
                          className={
                            m.toneMode === 'off' ? 'text-slate-500' : 'text-emerald-400 font-semibold'
                          }
                        >
                          {formatToneLabel(m.toneMode)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
