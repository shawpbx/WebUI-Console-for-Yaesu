import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  RefreshCw,
  TerminalSquare,
  Usb,
  X,
} from 'lucide-react';
import type { HardwareScanResult, RadioProfile } from '../types';

interface HardwareSetupModalProps {
  open: boolean;
  token: string;
  profiles: RadioProfile[];
  activeProfileId: string;
  onClose: () => void;
  onProfilesUpdated: (profiles: RadioProfile[]) => void;
  onSelectProfile: (profileId: string) => void;
}

export const HardwareSetupModal: React.FC<HardwareSetupModalProps> = ({
  open,
  token,
  profiles,
  activeProfileId,
  onClose,
  onProfilesUpdated,
  onSelectProfile,
}) => {
  const [tab, setTab] = useState<'profiles' | 'hardware' | 'pi-install'>('profiles');
  const [editingId, setEditingId] = useState<string>(activeProfileId || profiles[0]?.id || '');
  const [draft, setDraft] = useState<RadioProfile | null>(null);
  const [scan, setScan] = useState<HardwareScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [installScript, setInstallScript] = useState<string>('');
  const [copiedScript, setCopiedScript] = useState(false);

  useEffect(() => {
    if (!open) return;
    const target = profiles.find((p) => p.id === editingId) ?? profiles[0];
    if (target) {
      setEditingId(target.id);
      setDraft({ ...target });
    }
  }, [open, editingId, profiles]);

  const runHardwareScan = async () => {
    setScanning(true);
    setMessage(null);
    try {
      const res = await fetch('/api/hardware/scan', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setScan(await res.json());
      }
    } finally {
      setScanning(false);
    }
  };

  const fetchInstallScript = async () => {
    if (installScript) return;
    const res = await fetch('/api/installer/script', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      setInstallScript(data.content || '');
    }
  };

  useEffect(() => {
    if (open && tab === 'hardware' && !scan) {
      runHardwareScan();
    }
    if (open && tab === 'pi-install') {
      fetchInstallScript();
    }
  }, [open, tab]);

  if (!open) return null;

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/profiles/${encodeURIComponent(draft.id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || 'Could not save profile');
        return;
      }
      onProfilesUpdated(data.profiles);
      setMessage(`Saved ${draft.name}.`);
    } catch {
      setMessage('Network error saving profile.');
    } finally {
      setSaving(false);
    }
  };

  const downloadInstallScript = () => {
    if (!installScript) return;
    const blob = new Blob([installScript], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'install.sh';
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyInstallScript = async () => {
    if (!installScript) return;
    await navigator.clipboard.writeText(installScript);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Hardware and Radio Profile Configuration"
    >
      <div className="w-full max-w-4xl max-h-[90vh] bg-[#11161F] border border-[#263144] rounded-lg flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#1E2736] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Hardware Binding &amp; Raspberry Pi Setup
            </h2>
            <p className="text-xs text-slate-400">
              Bind Silicon Labs CP210x Dual UART pairs, ALSA USB Audio CODECs, and radio profiles
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close configuration"
            className="p-2 rounded hover:bg-[#1B2331] text-slate-400 hover:text-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-6 pt-3 border-b border-[#1E2736] flex items-center gap-6 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setTab('profiles')}
            className={`pb-3 border-b-2 transition-colors cursor-pointer ${
              tab === 'profiles'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Radio Profiles (FT-710 / FTX-1)
          </button>
          <button
            type="button"
            onClick={() => setTab('hardware')}
            className={`pb-3 border-b-2 transition-colors cursor-pointer ${
              tab === 'hardware'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            USB Serial &amp; ALSA Scan
          </button>
          <button
            type="button"
            onClick={() => setTab('pi-install')}
            className={`pb-3 border-b-2 transition-colors cursor-pointer ${
              tab === 'pi-install'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Raspberry Pi 4 Installer (install.sh)
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {tab === 'profiles' && draft && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {profiles.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setEditingId(p.id)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded border transition-colors cursor-pointer ${
                        editingId === p.id
                          ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                          : 'bg-[#161C27] border-[#263247] text-slate-300 hover:bg-[#1E2736]'
                      }`}
                    >
                      {p.model} · {p.name}
                    </button>
                  ))}
                </div>
                {draft.id !== activeProfileId && (
                  <button
                    type="button"
                    onClick={() => onSelectProfile(draft.id)}
                    className="px-3 py-1.5 text-xs font-semibold rounded bg-emerald-500/20 border border-emerald-500/60 text-emerald-300 hover:bg-emerald-500/30 cursor-pointer"
                  >
                    Activate This Radio
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Profile Name</label>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Transceiver Model</label>
                  <select
                    value={draft.model}
                    onChange={(e) =>
                      setDraft({ ...draft, model: e.target.value as 'FT-710' | 'FTX-1' })
                    }
                    className="w-full px-3 py-2 text-xs bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  >
                    <option value="FTX-1">Yaesu FTX-1 (HF/50/144/430 + C4FM)</option>
                    <option value="FT-710">Yaesu FT-710 (HF/50 MHz)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Transport Mode</label>
                  <select
                    value={draft.transport}
                    onChange={(e) =>
                      setDraft({ ...draft, transport: e.target.value as 'serial' | 'virtual' })
                    }
                    className="w-full px-3 py-2 text-xs bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  >
                    <option value="serial">USB Serial + ALSA Hardware (Raspberry Pi)</option>
                    <option value="virtual">Virtual Bench Transceiver (No USB Hardware)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Enhanced CAT Baud Rate</label>
                  <select
                    value={draft.baudRate}
                    onChange={(e) =>
                      setDraft({ ...draft, baudRate: Number(e.target.value) as 38400 | 115200 })
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  >
                    <option value={38400}>38400 bps (Yaesu Factory Default)</option>
                    <option value={115200}>115200 bps (High-Speed CAT)</option>
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">
                    Enhanced CAT Port (CAT-1 · CP210x if00)
                  </label>
                  <input
                    type="text"
                    value={draft.enhancedPort}
                    onChange={(e) => setDraft({ ...draft, enhancedPort: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">
                    Standard Keying Port (CAT-2 · CP210x if01 · DTR/RTS PTT &amp; CW)
                  </label>
                  <input
                    type="text"
                    value={draft.standardPort}
                    onChange={(e) => setDraft({ ...draft, standardPort: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Standard Port PTT Keying (RPTT)
                  </label>
                  <select
                    value={draft.pttKeyingPin}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        pttKeyingPin: e.target.value as 'OFF' | 'RTS' | 'DTR',
                      })
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  >
                    <option value="OFF">OFF (CAT TX1; / TX0; only)</option>
                    <option value="RTS">RTS Line + CAT TX</option>
                    <option value="DTR">DTR Line + CAT TX</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {draft.model === 'FTX-1' ? 'FTX-1 RF Output Stage' : 'CAT Stop Bits'}
                  </label>
                  {draft.model === 'FTX-1' ? (
                    <select
                      value={draft.ftx1HeadType}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          ftx1HeadType: e.target.value as 'field' | 'optima',
                        })
                      }
                      className="w-full px-3 py-2 text-xs font-mono bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                    >
                      <option value="optima">SPA-1 Optima (5–100 W · PC2xxx;)</option>
                      <option value="field">Field Head Only (5–10 W · PC1xxx;)</option>
                    </select>
                  ) : (
                    <select
                      value={draft.stopBits}
                      onChange={(e) =>
                        setDraft({ ...draft, stopBits: Number(e.target.value) as 1 | 2 })
                      }
                      className="w-full px-3 py-2 text-xs font-mono bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                    >
                      <option value={1}>1 Stop Bit</option>
                      <option value={2}>2 Stop Bits</option>
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    ALSA Capture Device (RX from Radio USB CODEC)
                  </label>
                  <input
                    type="text"
                    value={draft.alsaCaptureDevice}
                    onChange={(e) => setDraft({ ...draft, alsaCaptureDevice: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    ALSA Playback Device (TX to Radio USB CODEC)
                  </label>
                  <input
                    type="text"
                    value={draft.alsaPlaybackDevice}
                    onChange={(e) => setDraft({ ...draft, alsaPlaybackDevice: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[#1E2736]">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.autoInformation}
                    onChange={(e) => setDraft({ ...draft, autoInformation: e.target.checked })}
                    className="accent-sky-400"
                  />
                  Enable Auto Information (AI1;) for real-time physical VFO dial sync
                </label>

                <div className="flex items-center gap-3">
                  {message && <span className="text-xs text-emerald-400">{message}</span>}
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving}
                    className="px-4 py-2 text-xs font-semibold rounded bg-sky-500 hover:bg-sky-400 text-slate-950 disabled:opacity-50 cursor-pointer"
                  >
                    {saving ? 'Saving...' : 'Save Profile'}
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'hardware' && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <div className="text-xs text-slate-400">
                  Scanning <code className="text-slate-200">/dev/serial/by-id/</code> and ALSA{' '}
                  <code className="text-slate-200">arecord -l / aplay -l</code> on host ({scan?.platform || 'linux'}).
                </div>
                <button
                  type="button"
                  onClick={runHardwareScan}
                  disabled={scanning}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#263247] text-sky-300 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  Rescan USB &amp; Audio
                </button>
              </div>

              {/* CP210x Dual UART Pairs */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-2">
                  <Usb className="w-3.5 h-3.5 text-sky-400" />
                  Detected Silicon Labs CP210x Dual UART Bridges
                </h3>
                {!scan || scan.cp210xPairs.length === 0 ? (
                  <div className="bg-[#0B0F17] border border-[#1E2838] rounded p-4 text-xs text-slate-400">
                    No physical Silicon Labs CP210x dual UART bridges detected on this host. Plug in your Yaesu FT-710 or FTX-1 USB cable on the Raspberry Pi 4 and click Rescan, or continue testing with Virtual Bench mode.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {scan.cp210xPairs.map((pair) => (
                      <div
                        key={pair.serialGroup}
                        className="bg-[#0B0F17] border border-[#1E2838] rounded p-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="text-xs font-mono space-y-1">
                          <div className="text-slate-100 font-semibold">{pair.label}</div>
                          <div className="text-slate-400">Enhanced: {pair.enhancedPort}</div>
                          <div className="text-slate-400">Standard: {pair.standardPort}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (draft) {
                              setDraft({
                                ...draft,
                                transport: 'serial',
                                enhancedPort: pair.enhancedPort,
                                standardPort: pair.standardPort,
                              });
                              setTab('profiles');
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-semibold rounded bg-sky-500/20 border border-sky-400 text-sky-300 hover:bg-sky-500/30 cursor-pointer"
                        >
                          Bind to {draft?.model || 'Profile'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* ALSA Audio CODECs */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-2">
                  <Cpu className="w-3.5 h-3.5 text-amber-400" />
                  Detected ALSA Audio Devices (USB Audio CODEC)
                </h3>
                {!scan || (scan.alsaCapture.length === 0 && scan.alsaPlayback.length === 0) ? (
                  <div className="bg-[#0B0F17] border border-[#1E2838] rounded p-4 text-xs text-slate-400">
                    No ALSA capture/playback sound cards returned by <code>arecord -l</code> on this host.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {scan.alsaCapture.map((dev) => (
                      <div
                        key={`cap-${dev.id}`}
                        className="bg-[#0B0F17] border border-[#1E2838] rounded p-3 flex items-center justify-between gap-2"
                      >
                        <div className="text-xs font-mono min-w-0">
                          <div className="text-slate-200 truncate">{dev.name}</div>
                          <div className="text-slate-400">{dev.id} · Capture/Playback</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (draft) {
                              setDraft({
                                ...draft,
                                alsaCaptureDevice: dev.id,
                                alsaPlaybackDevice: dev.id,
                              });
                              setTab('profiles');
                            }
                          }}
                          className="px-2.5 py-1 text-xs font-semibold rounded bg-amber-500/20 border border-amber-400 text-amber-300 shrink-0 cursor-pointer"
                        >
                          Use CODEC
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'pi-install' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <TerminalSquare className="w-4 h-4 text-sky-400" />
                  <span>
                    Single-command Raspberry Pi 4 (Debian 64-bit) installer: Node.js, ALSA/Opus,{' '}
                    <code>dialout</code>/<code>audio</code> groups, CP210x udev rules, and systemd service.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={copyInstallScript}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#263247] text-slate-200 cursor-pointer"
                  >
                    {copiedScript ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedScript ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={downloadInstallScript}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-sky-500 hover:bg-sky-400 text-slate-950 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download install.sh
                  </button>
                </div>
              </div>

              <pre className="p-4 bg-[#080B10] border border-[#1D2636] rounded text-[11px] font-mono text-slate-300 overflow-x-auto max-h-96 leading-relaxed">
                {installScript || 'Loading install.sh...'}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
