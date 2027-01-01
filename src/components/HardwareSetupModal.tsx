import React, { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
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

export type SetupModalTab = 'profiles' | 'hardware' | 'pi-install' | 'update';

interface UpdateStatus {
  gitAvailable: boolean;
  branch: string;
  currentCommit: string;
  commitMessage: string;
  commitsBehind: number;
  updateAvailable: boolean;
  inProgress: boolean;
  lastOutput: string;
  error: string | null;
}

interface HardwareSetupModalProps {
  open: boolean;
  initialTab?: SetupModalTab;
  token: string;
  profiles: RadioProfile[];
  activeProfileId: string;
  onClose: () => void;
  onProfilesUpdated: (profiles: RadioProfile[]) => void;
  onSelectProfile: (profileId: string) => void;
}

export const HardwareSetupModal: React.FC<HardwareSetupModalProps> = ({
  open,
  initialTab = 'profiles',
  token,
  profiles,
  activeProfileId,
  onClose,
  onProfilesUpdated,
  onSelectProfile,
}) => {
  const [tab, setTab] = useState<SetupModalTab>(initialTab);
  const [editingId, setEditingId] = useState<string>(activeProfileId || profiles[0]?.id || '');
  const [draft, setDraft] = useState<RadioProfile | null>(null);
  const [scan, setScan] = useState<HardwareScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [messageIsError, setMessageIsError] = useState(false);
  const [installScript, setInstallScript] = useState<string>('');
  const [copiedScript, setCopiedScript] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [updateLog, setUpdateLog] = useState<string>('');
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [restartingAfterUpdate, setRestartingAfterUpdate] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const target = profiles.find((p) => p.id === editingId) ?? profiles[0];
    if (target) {
      setEditingId(target.id);
      setDraft({ ...target });
    }
  }, [open, editingId]);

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

  const checkForUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const res = await fetch('/api/system/update/status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data: UpdateStatus = await res.json();
        setUpdateStatus(data);
        if (data.lastOutput) setUpdateLog(data.lastOutput);
        if (data.error) setUpdateError(data.error);
      }
    } catch {
      setUpdateError('Could not reach server to check for updates.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const applyUpdate = async () => {
    setApplyingUpdate(true);
    setUpdateError(null);
    setUpdateLog('==> Starting git pull, npm install, and production build...\n');
    try {
      const res = await fetch('/api/system/update', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.output) setUpdateLog(data.output);
      if (!res.ok || !data.ok) {
        setUpdateError(data.error || 'Update failed.');
        setApplyingUpdate(false);
        return;
      }
      if (data.restarting) {
        setRestartingAfterUpdate(true);
        // Wait for systemd to restart the service, then refresh browser cleanly
        const pollRestart = setInterval(async () => {
          try {
            const ping = await fetch('/api/auth/status', { cache: 'no-store' });
            if (ping.ok) {
              clearInterval(pollRestart);
              window.location.reload();
            }
          } catch {
            // Still restarting
          }
        }, 1500);
      }
    } catch {
      setUpdateError('Connection interrupted during update.');
      setApplyingUpdate(false);
    }
  };

  useEffect(() => {
    if (open) {
      runHardwareScan();
    }
  }, [open]);

  useEffect(() => {
    if (open && tab === 'pi-install') {
      fetchInstallScript();
    }
    if (open && tab === 'update') {
      checkForUpdates();
    }
  }, [open, tab]);

  if (!open) return null;

  const saveProfile = async (profileToSave: RadioProfile) => {
    setSaving(true);
    setMessage(null);
    setMessageIsError(false);
    try {
      const res = await fetch(`/api/profiles/${encodeURIComponent(profileToSave.id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(profileToSave),
      });
      const rawText = await res.text();
      let data: { error?: string; profile?: RadioProfile; profiles?: RadioProfile[] } = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        // Non-JSON response body (e.g., proxy or restart page)
      }
      if (!res.ok) {
        setMessageIsError(true);
        if (res.status === 401) {
          setMessage('Session expired — please refresh and sign in again.');
        } else {
          setMessage(data.error || `Could not save profile (HTTP ${res.status}).`);
        }
        return;
      }
      setDraft(data.profile ?? profileToSave);
      if (data.profiles) {
        onProfilesUpdated(data.profiles);
      }
      setMessageIsError(false);
      setMessage(`Saved ${profileToSave.name}.`);
    } catch (err) {
      setMessageIsError(true);
      const detail = err instanceof Error ? err.message : 'Server unreachable';
      setMessage(`Network error saving profile (${detail}).`);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (!draft) return;
    await saveProfile(draft);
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
            Radio Profiles (FTX-1 / FT-710 / FTDX-3000)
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
            className={`pb-3 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'pi-install'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Raspberry Pi 4 Installer (install.sh)
          </button>
          <button
            type="button"
            onClick={() => setTab('update')}
            className={`pb-3 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'update'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            System Update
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
                      setDraft({
                        ...draft,
                        model: e.target.value as 'FT-710' | 'FTX-1' | 'FTDX-3000',
                      })
                    }
                    className="w-full px-3 py-2 text-xs bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  >
                    <option value="FTX-1">Yaesu FTX-1 (HF/50/144/430 + C4FM)</option>
                    <option value="FT-710">Yaesu FT-710 (HF/50 MHz)</option>
                    <option value="FTDX-3000">Yaesu FTDX-3000 (HF/50 MHz · ANT 1/2/3)</option>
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
                      setDraft({
                        ...draft,
                        baudRate: Number(e.target.value) as 4800 | 9600 | 19200 | 38400 | 115200,
                      })
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0A0D12] border border-[#263144] rounded text-slate-100"
                  >
                    <option value={4800}>4800 bps (FTDX-3000 Factory Default)</option>
                    <option value={9600}>9600 bps</option>
                    <option value={19200}>19200 bps</option>
                    <option value={38400}>38400 bps (Recommended Yaesu USB CAT)</option>
                    <option value={115200}>115200 bps (FTX-1 / FT-710 High-Speed CAT)</option>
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
                  {message && (
                    <span className={`text-xs ${messageIsError ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {message}
                    </span>
                  )}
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
                    No physical Silicon Labs CP210x dual UART bridges detected on this host. Plug in your Yaesu FTX-1, FT-710, or FTDX-3000 USB cable on the Raspberry Pi and click Rescan, or continue testing with Virtual Bench mode.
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
                          onClick={async () => {
                            if (draft) {
                              const next: RadioProfile = {
                                ...draft,
                                transport: 'serial',
                                enhancedPort: pair.enhancedPort,
                                standardPort: pair.standardPort,
                              };
                              setDraft(next);
                              await saveProfile(next);
                              setTab('profiles');
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-semibold rounded bg-sky-500/20 border border-sky-400 text-sky-300 hover:bg-sky-500/30 cursor-pointer"
                        >
                          Bind &amp; Save to {draft?.model || 'Profile'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* All Individual Serial Ports */}
              {scan && scan.serialPorts.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-200">
                    All Detected Serial Ports (/dev/serial/by-id)
                  </h3>
                  <div className="space-y-1.5">
                    {scan.serialPorts.map((port) => (
                      <div
                        key={port.path}
                        className="bg-[#0B0F17] border border-[#1E2838] rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
                      >
                        <div className="min-w-0">
                          <div className="text-slate-200 truncate">{port.path}</div>
                          <div className="text-[11px] text-slate-500">
                            Target: {port.realPath} · Role: {port.interfaceRole}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (draft) {
                                setDraft({
                                  ...draft,
                                  transport: 'serial',
                                  enhancedPort: port.path,
                                });
                                setTab('profiles');
                              }
                            }}
                            className="px-2 py-1 text-[11px] font-semibold rounded bg-[#161C27] hover:bg-sky-500/20 border border-[#263247] hover:border-sky-400 text-sky-300 cursor-pointer"
                          >
                            Set Enhanced
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (draft) {
                                setDraft({
                                  ...draft,
                                  standardPort: port.path,
                                });
                                setTab('profiles');
                              }
                            }}
                            className="px-2 py-1 text-[11px] font-semibold rounded bg-[#161C27] hover:bg-amber-500/20 border border-[#263247] hover:border-amber-400 text-amber-300 cursor-pointer"
                          >
                            Set Standard
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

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
                          <div className="text-slate-400">
                            {dev.id} · {dev.isUsbAudioCodec ? 'USB Audio CODEC' : 'Capture/Playback'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            if (draft) {
                              const next: RadioProfile = {
                                ...draft,
                                alsaCaptureDevice: dev.id,
                                alsaPlaybackDevice: dev.id,
                              };
                              setDraft(next);
                              await saveProfile(next);
                              setTab('profiles');
                            }
                          }}
                          className="px-2.5 py-1 text-xs font-semibold rounded bg-amber-500/20 border border-amber-400 text-amber-300 shrink-0 cursor-pointer"
                        >
                          Use &amp; Save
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
                    Single-command Raspberry Pi (3/4/5 · Debian 64-bit) installer: Node.js, ALSA/Opus,{' '}
                    <code>dialout</code>/<code>audio</code> groups, FTX-1 / FT-710 / FTDX-3000 udev rules,
                    systemd service, Caddy HTTPS (port 443), and optional <code>--kiosk</code> Maestro 7&quot; autostart.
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

          {tab === 'update' && (
            <div className="space-y-4">
              <div className="bg-[#0B0F17] border border-[#1E2838] rounded p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 text-xs font-mono">
                  <div className="text-slate-200 font-semibold">
                    {updateStatus?.gitAvailable
                      ? `Branch ${updateStatus.branch} · Commit ${updateStatus.currentCommit}`
                      : 'Git Repository Status'}
                  </div>
                  <div className="text-slate-400">
                    {updateStatus?.commitMessage || 'Checking installed revision...'}
                  </div>
                  {updateStatus?.gitAvailable && (
                    <div
                      className={
                        updateStatus.updateAvailable ? 'text-amber-300 font-semibold' : 'text-emerald-400'
                      }
                    >
                      {updateStatus.updateAvailable
                        ? `${updateStatus.commitsBehind} new commit(s) available on origin`
                        : 'Up to date with origin'}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={checkForUpdates}
                    disabled={checkingUpdate || applyingUpdate}
                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded bg-[#161C27] hover:bg-[#1E2736] border border-[#263247] text-slate-200 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                    Check for Updates
                  </button>
                  <button
                    type="button"
                    onClick={applyUpdate}
                    disabled={applyingUpdate || restartingAfterUpdate || !updateStatus?.gitAvailable}
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 cursor-pointer"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    {restartingAfterUpdate
                      ? 'Restarting Service...'
                      : applyingUpdate
                        ? 'Updating & Building...'
                        : 'Pull & Install Update'}
                  </button>
                </div>
              </div>

              {updateError && (
                <div className="text-xs text-rose-300 bg-rose-950/50 border border-rose-800/70 rounded px-3.5 py-2.5">
                  {updateError}
                </div>
              )}

              {restartingAfterUpdate && (
                <div className="text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-800/60 rounded px-3.5 py-2.5">
                  Update installed successfully. Waiting for systemd to restart yaesu-webui and reload this page...
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-300">Update Output Log</div>
                <pre className="p-4 bg-[#080B10] border border-[#1D2636] rounded text-[11px] font-mono text-slate-300 overflow-x-auto max-h-72 min-h-[120px] leading-relaxed">
                  {updateLog ||
                    'Click "Pull & Install Update" to run git pull --ff-only, npm install, npm run build, and automatically restart yaesu-webui.service.'}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
