import { EventEmitter } from 'node:events';
import { SerialPort } from 'serialport';
import { AudioBridge } from './audioBridge.ts';
import {
  buildReadMemoryChannel,
  buildReadMemoryTag,
  buildReadRepeaterOffset,
  buildSelectBand,
  buildSelectMemoryChannel,
  buildSetAntenna,
  buildSetAtu,
  buildSetCtcssIndex,
  buildSetDcsIndex,
  buildSetDnr,
  buildSetFilterWidth,
  buildSetFreqA,
  buildSetFreqB,
  buildSetIfShift,
  buildSetMode,
  buildSetPower,
  buildSetPowerSwitch,
  buildSetRepeaterOffset,
  buildSetRepeaterShift,
  buildSetSplit,
  buildSetSquelch,
  buildSetToneMode,
  buildSetVfoMemoryMode,
  buildWriteMemoryChannel,
  buildWriteMemoryTag,
  getFilterWidthLabel,
  getRepeaterBandFromHz,
  padNumber,
  parseCatResponse,
  parseMemoryReadFrame,
  parseMemoryTagFrame,
} from './catProtocol.ts';
import { loadProfiles, saveProfiles, validateProfilePatch } from './configStore.ts';
import type {
  CatLogEntry,
  MemoryChannel,
  RadioModeCode,
  RadioProfile,
  RadioState,
  RepeaterShift,
  SquelchGateMode,
  ToneMode,
} from './types.ts';
import { VirtualYaesuRig } from './virtualRig.ts';

const PTT_WATCHDOG_TIMEOUT_MS = 1500;
const RAW_CAT_REGEX = /^[A-Za-z0-9+\-. ]{2,64};$/;

export class RadioManager extends EventEmitter {
  private profiles: RadioProfile[] = [];
  private activeProfileId = '';
  private state!: RadioState;
  private enhancedSerial: SerialPort | null = null;
  private standardSerial: SerialPort | null = null;
  private virtualRig: VirtualYaesuRig | null = null;
  private serialRxBuf = '';
  private commandQueue: string[] = [];
  private queueTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private pollTick = 0;
  private pttOwnerClientId: string | null = null;
  private lastHeartbeatMs = Date.now();
  private catLog: CatLogEntry[] = [];
  private atuPrefix = '00';
  private atuPrefixLearned = false;
  private pendingAtuFallbacks: string[] = [];
  private lastAtuSendTs = 0;
  private atuReadbackTimer: ReturnType<typeof setTimeout> | null = null;
  private atuTuneStepTimer: ReturnType<typeof setTimeout> | null = null;
  private powerWakeTimer: ReturnType<typeof setTimeout> | null = null;
  private powerWakeVerifyTimer: ReturnType<typeof setTimeout> | null = null;
  private powerWakePending = false;
  private txStartedAtMs: number | null = null;
  private lastActivityMs = Date.now();
  private lastAutoOffBroadcastSec: number | null = null;
  private memoryChannels = new Map<number, MemoryChannel>();
  private memoryScanQueue: number[] = [];
  private memoryScanPendingCh: number | null = null;
  private memoryScanWaitingTag = false;
  private memoryScanTotal = 0;
  private memoryScanTimer: ReturnType<typeof setTimeout> | null = null;
  public readonly audioBridge: AudioBridge;

  constructor() {
    super();
    const rate = parseInt(process.env.AUDIO_SAMPLE_RATE || '16000', 10);
    this.audioBridge = new AudioBridge(rate === 48000 ? 48000 : 16000);
    this.audioBridge.on('rx-frame', (buf: Buffer) => {
      this.emit('audio-rx', buf);
    });
    this.audioBridge.on('error-message', (msg: string) => {
      if (this.state) {
        this.state.lastError = msg;
        this.pushCatLog('SYS', msg);
        this.emitState();
      }
    });
  }

  public async init(): Promise<void> {
    this.profiles = await loadProfiles();
    const initial = this.profiles[0];
    this.state = this.createInitialState(initial);
    await this.selectProfile(initial.id);
    this.startWatchdog();
  }

  private createInitialState(profile: RadioProfile): RadioState {
    const isFtx1 = profile.model === 'FTX-1';
    const maxW = isFtx1 && profile.ftx1HeadType === 'field' ? 10 : 100;
    const autoOffMin =
      typeof profile.autoPowerOffMinutes === 'number' && profile.autoPowerOffMinutes > 0
        ? Math.min(480, Math.round(profile.autoPowerOffMinutes))
        : 0;
    const txTotSec =
      typeof profile.txTimeoutSec === 'number'
        ? profile.txTimeoutSec <= 0
          ? 0
          : Math.max(10, Math.min(600, Math.round(profile.txTimeoutSec)))
        : 180;
    return {
      profileId: profile.id,
      model: profile.model,
      ftx1HeadType: profile.ftx1HeadType,
      transport: profile.transport,
      connected: false,
      powerOn: true,
      radioId: isFtx1 ? '0840' : profile.model === 'FTDX-3000' ? '0462' : '0800',
      firmwareVersion: isFtx1 ? '01.12' : profile.model === 'FTDX-3000' ? '01.25' : '01.09',
      aiEnabled: profile.autoInformation,
      vfoAHz: isFtx1 ? 14_250_000 : profile.model === 'FTDX-3000' ? 14_250_000 : 7_074_000,
      vfoBHz: isFtx1 ? 144_200_000 : profile.model === 'FTDX-3000' ? 14_255_000 : 7_185_000,
      modeA: isFtx1 || profile.model === 'FTDX-3000' ? '2' : 'C',
      modeB: isFtx1 ? 'H' : profile.model === 'FTDX-3000' ? '2' : '1',
      split: false,
      txOnSub: false,
      rfPowerWatts: isFtx1 && profile.ftx1HeadType === 'field' ? 10 : profile.model === 'FTDX-3000' ? 100 : 50,
      maxPowerWatts: maxW,
      minPowerWatts: 5,
      filterWidthCode: 13,
      filterWidthLabel: getFilterWidthLabel(isFtx1 || profile.model === 'FTDX-3000' ? '2' : 'C', 13),
      narrow: false,
      ifShiftHz: 0,
      autoNotch: false,
      manualNotch: false,
      manualNotchHz: 1000,
      dnrLevel: 0,
      dnrMax: isFtx1 ? 10 : 15,
      nbLevel: 0,
      preamp: 1,
      attenuator: 0,
      agcMode: 4,
      atuState: 'off',
      antennaPort: 1,
      repeaterShift: 'simplex',
      repeaterOffsetKHz: isFtx1 ? 600 : 100,
      toneMode: 'off',
      ctcssIndex: 8, // 88.5 Hz
      dcsIndex: 0, // 023
      vfoMemoryMode: 'vfo',
      memoryChannel: 1,
      memoryScanning: false,
      memoryScanProgress: null,
      afGain: 148,
      rfGain: 255,
      squelch: 0,
      rxBusy: true,
      squelchGateMode: profile.squelchGateMode === 'open' ? 'open' : 'auto',
      squelchMuted: false,
      micGain: 45,
      rxAudioGain: 85,
      txAudioGain: 75,
      txActive: false,
      moxActive: false,
      hiSwr: false,
      sMeterRaw: 0,
      sMeterDbm: -127,
      poMeterRaw: 0,
      poWatts: 0,
      swrRaw: 0,
      swrRatio: 1.0,
      alcRaw: 0,
      vddVolts: 13.8,
      pttWatchdogTripped: false,
      txTimeoutSec: txTotSec,
      txElapsedSec: 0,
      txTimeoutTripped: false,
      autoPowerOffMinutes: autoOffMin,
      autoPowerOffRemainingSec: autoOffMin > 0 ? autoOffMin * 60 : null,
      autoPowerOffTriggered: false,
      lastHeartbeatAgeMs: 0,
      audioActive: false,
      audioBackend: 'idle',
      sampleRate: this.audioBridge.sampleRate,
      lastError: null,
    };
  }

  public getProfiles(): RadioProfile[] {
    return this.profiles;
  }

  public getActiveProfile(): RadioProfile {
    return this.profiles.find((p) => p.id === this.activeProfileId) ?? this.profiles[0];
  }

  public getState(): RadioState {
    return {
      ...this.state,
      lastHeartbeatAgeMs: Math.max(0, Date.now() - this.lastHeartbeatMs),
      audioActive: this.audioBridge.isActive(),
      audioBackend: this.audioBridge.getBackend(),
    };
  }

  public getCatLog(): CatLogEntry[] {
    return this.catLog;
  }

  public getMemoryChannels(): MemoryChannel[] {
    return Array.from(this.memoryChannels.values())
      .filter((m) => !m.empty && m.frequencyHz > 0)
      .sort((a, b) => a.channel - b.channel);
  }

  private emitMemories(): void {
    this.emit('memories', this.getMemoryChannels());
  }

  private cancelMemoryScan(): void {
    if (this.memoryScanTimer) {
      clearTimeout(this.memoryScanTimer);
      this.memoryScanTimer = null;
    }
    this.memoryScanQueue = [];
    this.memoryScanPendingCh = null;
    this.memoryScanWaitingTag = false;
    this.memoryScanTotal = 0;
    if (this.state && (this.state.memoryScanning || this.state.memoryScanProgress !== null)) {
      this.state.memoryScanning = false;
      this.state.memoryScanProgress = null;
      this.emitState();
    }
  }

  private startMemoryScan(startCh = 1, endCh = 25): void {
    if (!this.state.connected || !this.state.powerOn) return;
    this.cancelMemoryScan();
    const s = Math.max(1, Math.min(99, Math.round(startCh)));
    const e = Math.max(s, Math.min(99, Math.round(endCh)));
    const list: number[] = [];
    for (let ch = s; ch <= e; ch++) {
      list.push(ch);
    }
    this.memoryScanQueue = list;
    this.memoryScanTotal = list.length;
    this.state.memoryScanning = true;
    this.state.memoryScanProgress = { current: 0, total: list.length };
    this.pushCatLog('SYS', `Scanning radio memory channels ${s}-${e}...`);
    this.emitState();
    this.scanNextMemoryChannel();
  }

  private scanNextMemoryChannel(): void {
    if (this.memoryScanTimer) {
      clearTimeout(this.memoryScanTimer);
      this.memoryScanTimer = null;
    }
    if (!this.state.connected || !this.state.powerOn || this.memoryScanQueue.length === 0) {
      this.memoryScanPendingCh = null;
      this.memoryScanWaitingTag = false;
      this.state.memoryScanning = false;
      this.state.memoryScanProgress = null;
      this.emitMemories();
      this.emitState();
      return;
    }
    const profile = this.getActiveProfile();
    const ch = this.memoryScanQueue.shift()!;
    this.memoryScanPendingCh = ch;
    this.memoryScanWaitingTag = false;
    this.state.memoryScanProgress = {
      current: this.memoryScanTotal - this.memoryScanQueue.length,
      total: this.memoryScanTotal,
    };
    this.emitState();
    this.enqueueCommand(buildReadMemoryChannel(ch, profile.model));
    this.memoryScanTimer = setTimeout(() => {
      this.scanNextMemoryChannel();
    }, 350);
  }

  private pushCatLog(dir: 'TX' | 'RX' | 'SYS', frame: string): void {
    const entry: CatLogEntry = { ts: Date.now(), dir, frame };
    this.catLog.push(entry);
    if (this.catLog.length > 80) {
      this.catLog.shift();
    }
    this.emit('cat-log', entry);
  }

  public async updateProfile(id: string, patch: Partial<RadioProfile>): Promise<RadioProfile> {
    const idx = this.profiles.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw new Error('Radio profile not found');
    }
    const updated = validateProfilePatch(this.profiles[idx], patch);
    this.profiles[idx] = updated;
    await saveProfiles(this.profiles);
    this.emit('profiles', this.profiles);

    if (id === this.activeProfileId) {
      // Reconnect active transceiver asynchronously so slow/stalled USB serial opens
      // never block or time out the HTTP profile-save response.
      void this.selectProfile(id).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.state.connected = false;
        this.state.lastError = `Reconnect error: ${msg}`;
        this.pushCatLog('SYS', this.state.lastError);
        this.emitState();
      });
    }
    return updated;
  }

  /**
   * Exclusively activates a single radio profile. Immediately tears down any active PTT,
   * audio stream, and serial ports from the previous radio before opening the next.
   */
  public async selectProfile(profileId: string): Promise<RadioState> {
    const profile = this.profiles.find((p) => p.id === profileId);
    if (!profile) {
      throw new Error(`Unknown radio profile: ${profileId}`);
    }

    await this.disconnectActive('Switching active transceiver');

    this.activeProfileId = profile.id;
    this.atuPrefix = profile.model === 'FTX-1' && profile.ftx1HeadType === 'field' ? '10' : '00';
    this.atuPrefixLearned = false;
    this.pendingAtuFallbacks = [];
    this.txStartedAtMs = null;
    this.lastActivityMs = Date.now();
    this.lastAutoOffBroadcastSec = null;
    this.memoryChannels.clear();
    this.cancelMemoryScan();
    this.state = this.createInitialState(profile);
    this.syncAudioSquelchGate();
    this.emitMemories();
    this.pushCatLog('SYS', `Activating ${profile.name} (${profile.model} · ${profile.transport.toUpperCase()})`);

    if (profile.transport === 'serial') {
      await this.openSerialTransport(profile);
    } else {
      this.openVirtualTransport(profile);
    }

    this.startCommandLoop();
    this.enqueueInitialSync(profile);
    this.emit('profiles', this.profiles);
    this.emitState();
    return this.getState();
  }

  private async openPortWithRetry(port: SerialPort, attempts = 2): Promise<void> {
    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
      const startedAt = Date.now();
      try {
        await new Promise<void>((resolve, reject) => {
          port.open((err) => (err ? reject(err) : resolve()));
        });
        return;
      } catch (err) {
        lastErr = err;
        const elapsedMs = Date.now() - startedAt;
        const msg = err instanceof Error ? err.message : String(err);
        // Only retry fast transient EIO errors; skip retry if kernel already blocked >2.5s (USB -110 timeout)
        if (i + 1 < attempts && elapsedMs < 2500 && msg.toLowerCase().includes('input/output error')) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  private async openSerialTransport(profile: RadioProfile): Promise<void> {
    try {
      const enhanced = new SerialPort({
        path: profile.enhancedPort,
        baudRate: profile.baudRate,
        dataBits: 8,
        stopBits: profile.stopBits,
        parity: 'none',
        hupcl: false,
        autoOpen: false,
      });

      // Attach listeners BEFORE opening so async SerialPort errors can never crash Node
      enhanced.on('error', (err) => {
        if (this.enhancedSerial !== enhanced) return;
        this.state.lastError = `Enhanced CAT port error: ${err.message}`;
        this.state.connected = false;
        this.pushCatLog('SYS', this.state.lastError);
        this.emitState();
      });

      enhanced.on('data', (chunk: Buffer) => {
        if (this.enhancedSerial !== enhanced) return;
        this.handleIncomingSerialText(chunk.toString('ascii'));
      });

      enhanced.on('close', () => {
        if (this.enhancedSerial === enhanced && this.activeProfileId === profile.id && profile.transport === 'serial') {
          this.state.connected = false;
          this.emitState();
        }
      });

      this.enhancedSerial = enhanced;
      await this.openPortWithRetry(enhanced, 2);

      // Open optional Standard port (CAT-2) for hardware RTS/DTR PTT/CW keying
      if (profile.standardPort && (profile.pttKeyingPin !== 'OFF' || profile.cwKeyingPin !== 'OFF')) {
        try {
          const standard = new SerialPort({
            path: profile.standardPort,
            baudRate: 4800,
            dataBits: 8,
            stopBits: 1,
            parity: 'none',
            hupcl: false,
            autoOpen: false,
          });

          // Always attach an error handler on Standard port so cp210x ioctl errors never crash Node
          standard.on('error', (stdErr) => {
            if (this.standardSerial !== standard) return;
            this.pushCatLog('SYS', `Standard keying port error (${stdErr.message}); using CAT TX; fallback`);
          });

          this.standardSerial = standard;
          await this.openPortWithRetry(standard, 2);

          // Ensure keying lines start unasserted (safe RX) with error-safe callback
          await new Promise<void>((resolve) => {
            standard.set({ rts: false, dtr: false }, (setErr) => {
              if (setErr) {
                this.pushCatLog('SYS', `Standard port RTS/DTR init warning: ${setErr.message}`);
              }
              resolve();
            });
          });
        } catch (stdErr) {
          const msg = stdErr instanceof Error ? stdErr.message : String(stdErr);
          this.pushCatLog('SYS', `Standard keying port unavailable (${msg}); using CAT TX; fallback`);
          this.standardSerial = null;
        }
      }

      this.state.connected = true;
      this.state.lastError = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.connected = false;
      this.state.lastError = `Cannot open ${profile.enhancedPort}: ${msg}`;
      this.pushCatLog('SYS', this.state.lastError);
      this.enhancedSerial = null;
    }
  }

  private openVirtualTransport(profile: RadioProfile): void {
    this.virtualRig = new VirtualYaesuRig(profile);
    this.virtualRig.on('frame', (frame: string) => {
      this.handleCatFrame(frame);
    });
    this.state.connected = true;
    this.state.lastError = null;
  }

  private async disconnectActive(reason: string): Promise<void> {
    // Safety first: force unkey before closing
    if (this.state?.txActive || this.state?.moxActive) {
      this.forceEmergencyUnkey(reason);
    }

    this.audioBridge.stop();

    if (this.queueTimer) {
      clearInterval(this.queueTimer);
      this.queueTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.atuReadbackTimer) {
      clearTimeout(this.atuReadbackTimer);
      this.atuReadbackTimer = null;
    }
    if (this.atuTuneStepTimer) {
      clearTimeout(this.atuTuneStepTimer);
      this.atuTuneStepTimer = null;
    }
    if (this.powerWakeTimer) {
      clearTimeout(this.powerWakeTimer);
      this.powerWakeTimer = null;
    }
    if (this.powerWakeVerifyTimer) {
      clearTimeout(this.powerWakeVerifyTimer);
      this.powerWakeVerifyTimer = null;
    }
    this.powerWakePending = false;
    this.cancelMemoryScan();
    this.txStartedAtMs = null;
    this.lastAutoOffBroadcastSec = null;
    this.pendingAtuFallbacks = [];
    this.commandQueue = [];
    this.serialRxBuf = '';

    if (this.virtualRig) {
      this.virtualRig.close();
      this.virtualRig = null;
    }

    const closePort = (port: SerialPort | null) =>
      new Promise<void>((resolve) => {
        if (!port || !port.isOpen) {
          resolve();
          return;
        }
        port.close(() => resolve());
      });

    await Promise.all([closePort(this.enhancedSerial), closePort(this.standardSerial)]);
    this.enhancedSerial = null;
    this.standardSerial = null;
  }

  private enqueueInitialSync(profile: RadioProfile): void {
    const cmds = [
      'PS;',
      'ID;',
      'VE0;',
      profile.autoInformation ? 'AI1;' : 'AI0;',
      'FA;',
      'FB;',
      'MD0;',
      'MD1;',
      'PC;',
      'ST;',
      'FT;',
      'SH0;',
      'NA0;',
      'IS0;',
      'BC0;',
      'BP00;',
      'BP01;',
      'RL0;',
      'NL0;',
      'PA0;',
      'RA0;',
      'GT0;',
      'AC;',
      ...(profile.model === 'FTX-1' ? ['RI0;'] : []),
      ...(profile.model === 'FTX-1' && profile.ftx1HeadType === 'optima' ? ['EX030704;'] : []),
      ...(profile.model === 'FTDX-3000' ? ['AN0;'] : []),
      'OS0;',
      'CT0;',
      'CN00;',
      ...(profile.model === 'FTX-1' ? ['CN01;', 'VM0;'] : []),
      'MC;',
      'AG0;',
      'RG0;',
      'SQ0;',
      ...(profile.model === 'FTX-1' ? [] : ['BY;']),
      'MG;',
      'TX;',
      'MX;',
      'SM0;',
      'RM8;',
    ];
    for (const c of cmds) {
      this.enqueueCommand(c);
    }
  }

  private startCommandLoop(): void {
    this.queueTimer = setInterval(() => {
      if (!this.state.connected || this.commandQueue.length === 0) return;
      const frame = this.commandQueue.shift()!;
      this.writeRawImmediate(frame);
    }, 28);

    this.pollTimer = setInterval(() => {
      if (!this.state.connected) return;
      this.pollTick++;
      if (!this.state.powerOn) {
        // Gently probe every ~3s on real serial so manually turning the radio back on
        // via its front-panel power button is automatically detected and resynced.
        if (!this.virtualRig && !this.powerWakePending && this.pollTick % 20 === 0) {
          this.writeRawImmediate('ID;', true);
        }
        return;
      }
      if (this.state.txActive) {
        this.enqueueCommand('RM5;', true); // PO
        this.enqueueCommand('RM6;', true); // SWR
        this.enqueueCommand('RM4;', true); // ALC
      } else {
        this.enqueueCommand('SM0;', true); // S-Meter
        // Poll squelch/TSQ open state for RX audio gate:
        // FTX-1 uses RI0; (P8 = 0 SQL Closed / 1 SQL Open BUSY); FT-710 uses BY; (BY00;/BY10;)
        this.enqueueCommand(this.state.model === 'FTX-1' ? 'RI0;' : 'BY;', true);
      }

      // While ATU is actively tuning, poll AC; (and RI0; on FTX-1) so UI clears tuning as soon as done
      if (this.state.atuState === 'tuning' && this.pollTick % 3 === 0) {
        this.enqueueCommand('AC;', true);
        if (this.state.model === 'FTX-1') {
          this.enqueueCommand('RI0;', true);
        }
      }

      // If AI1; is disabled, poll core VFO/mode/ATU state periodically
      if (!this.state.aiEnabled && this.pollTick % 4 === 0) {
        this.enqueueCommand('FA;', true);
        this.enqueueCommand('FB;', true);
        this.enqueueCommand('MD0;', true);
        this.enqueueCommand('PC;', true);
        this.enqueueCommand('AC;', true);
        if (this.state.model === 'FTX-1' && this.state.ftx1HeadType === 'optima') {
          this.enqueueCommand('EX030704;', true);
        }
      }

      // Refresh VDD voltage, ATU state, and antenna selection every ~4s
      if (this.pollTick % 24 === 0) {
        this.enqueueCommand('RM8;', true);
        this.enqueueCommand('AC;', true);
        if (this.state.model === 'FTX-1' && this.state.ftx1HeadType === 'optima') {
          this.enqueueCommand('EX030704;', true);
        } else if (this.state.model === 'FTDX-3000') {
          this.enqueueCommand('AN0;', true);
        }
      }
    }, 150);
  }

  private startWatchdog(): void {
    this.watchdogTimer = setInterval(() => {
      if (!this.state) return;
      const now = Date.now();

      // 1. Dead-man's switch (WebSocket heartbeat timeout during TX)
      if (this.state.txActive || this.state.moxActive) {
        const age = now - this.lastHeartbeatMs;
        if (age > PTT_WATCHDOG_TIMEOUT_MS) {
          this.forceEmergencyUnkey(`Dead-man's switch triggered (heartbeat silent for ${age} ms)`);
          this.state.pttWatchdogTripped = true;
          this.emit('watchdog', { ageMs: age });
          this.emitState();
        }
      }

      // 2. Transmit Time-Out Timer (TOT)
      if (this.state.txActive && this.state.atuState !== 'tuning') {
        if (this.txStartedAtMs === null) {
          this.txStartedAtMs = now;
        }
        const elapsedMs = now - this.txStartedAtMs;
        const elapsedSec = Math.floor(elapsedMs / 1000);
        if (this.state.txTimeoutSec > 0 && elapsedMs >= this.state.txTimeoutSec * 1000) {
          this.forceEmergencyUnkey(`Transmit Time-Out Timer reached (${this.state.txTimeoutSec}s)`);
          this.state.txTimeoutTripped = true;
          this.txStartedAtMs = null;
          this.state.txElapsedSec = 0;
          this.emitState();
        } else if (elapsedSec !== this.state.txElapsedSec) {
          this.state.txElapsedSec = elapsedSec;
          this.emitState();
        }
      } else if (this.txStartedAtMs !== null || this.state.txElapsedSec !== 0) {
        this.txStartedAtMs = null;
        this.state.txElapsedSec = 0;
        this.emitState();
      }

      // 3. Walk-away Auto Power-Off Timer (inactivity countdown)
      if (this.state.connected && this.state.powerOn && this.state.autoPowerOffMinutes > 0) {
        if (this.state.txActive || this.state.moxActive || this.state.atuState === 'tuning') {
          this.lastActivityMs = now;
        }
        const totalMs = this.state.autoPowerOffMinutes * 60_000;
        const remainingSec = Math.max(0, Math.ceil((totalMs - (now - this.lastActivityMs)) / 1000));
        if (remainingSec <= 0) {
          this.powerOffRadio('Walk-away auto power-off timer expired', true);
        } else if (remainingSec !== this.lastAutoOffBroadcastSec) {
          this.lastAutoOffBroadcastSec = remainingSec;
          this.state.autoPowerOffRemainingSec = remainingSec;
          this.emitState();
        }
      } else if (this.state.autoPowerOffRemainingSec !== null) {
        this.lastAutoOffBroadcastSec = null;
        this.state.autoPowerOffRemainingSec = null;
        this.emitState();
      }
    }, 150);
  }

  private clearPowerWakeTimers(): void {
    if (this.powerWakeTimer) {
      clearTimeout(this.powerWakeTimer);
      this.powerWakeTimer = null;
    }
    if (this.powerWakeVerifyTimer) {
      clearTimeout(this.powerWakeVerifyTimer);
      this.powerWakeVerifyTimer = null;
    }
    this.powerWakePending = false;
  }

  private powerOffRadio(reason: string, fromAutoTimer = false): void {
    this.clearPowerWakeTimers();
    if (this.atuReadbackTimer) {
      clearTimeout(this.atuReadbackTimer);
      this.atuReadbackTimer = null;
    }
    if (this.atuTuneStepTimer) {
      clearTimeout(this.atuTuneStepTimer);
      this.atuTuneStepTimer = null;
    }
    if (this.state.txActive || this.state.moxActive) {
      this.forceEmergencyUnkey(reason);
    }
    this.audioBridge.stop();
    this.commandQueue = [];
    this.pendingAtuFallbacks = [];
    this.txStartedAtMs = null;
    this.state.txElapsedSec = 0;
    this.state.txActive = false;
    this.state.moxActive = false;
    this.state.poMeterRaw = 0;
    this.state.poWatts = 0;
    this.state.swrRaw = 0;
    this.state.swrRatio = 1.0;
    this.state.alcRaw = 0;
    this.state.powerOn = false;
    this.state.autoPowerOffRemainingSec = null;
    this.lastAutoOffBroadcastSec = null;
    this.state.autoPowerOffTriggered = fromAutoTimer;

    this.pushCatLog('SYS', `POWER OFF: ${reason}`);
    this.writeRawImmediate(buildSetPowerSwitch(false));
    this.emitState();
  }

  private powerOnRadio(): void {
    this.clearPowerWakeTimers();
    const profile = this.getActiveProfile();
    this.lastActivityMs = Date.now();
    this.lastAutoOffBroadcastSec = null;
    this.state.autoPowerOffTriggered = false;

    if (this.virtualRig) {
      this.pushCatLog('SYS', 'Powering on virtual transceiver (PS1;)...');
      this.writeRawImmediate(buildSetPowerSwitch(true));
      this.state.powerOn = true;
      this.state.lastError = null;
      this.enqueueInitialSync(profile);
      this.emitState();
      return;
    }

    // Official Yaesu FTX-1 CAT Manual (2507-B p.22): PS only supports PS0; (Power OFF).
    // The FTX-1 hardware cannot be powered back on remotely over USB CAT.
    if (profile.model === 'FTX-1') {
      if (!this.state.connected && this.activeProfileId) {
        this.pushCatLog('SYS', 'Reopening FTX-1 CAT port to check if radio has been manually powered on...');
        void this.selectProfile(this.activeProfileId);
        return;
      }
      this.pushCatLog(
        'SYS',
        'FTX-1 firmware does not support remote CAT power-on (PS1;). Press the physical front-panel power button to turn it back on.'
      );
      this.state.lastError =
        'FTX-1 cannot power on via USB CAT (PS0; only). Press the front-panel power button — the console will auto-detect it.';
      this.writeRawImmediate('ID;', true);
      this.emitState();
      return;
    }

    // FT-710 CAT power-on sequence: dummy wake frame (ID;), wait 1.3s (1-2s window), then PS1;,
    // then verify the radio actually responds before marking powerOn = true.
    if (!this.state.connected && this.activeProfileId) {
      this.pushCatLog('SYS', 'Reopening CAT port before FT-710 power-on wake sequence...');
      void this.selectProfile(this.activeProfileId).then(() => {
        if (this.state.connected && !this.state.powerOn) {
          this.runFt710WakeSequence();
        }
      });
      return;
    }

    this.runFt710WakeSequence();
  }

  private runFt710WakeSequence(): void {
    this.clearPowerWakeTimers();
    this.powerWakePending = true;
    this.state.lastError = null;
    this.pushCatLog('SYS', 'Sending FT-710 CAT wake sequence: dummy ID; -> wait 1.3s -> PS1;');
    this.emitState();

    // Step 1: Send dummy frame to wake standby UART
    this.writeRawImmediate('ID;');

    // Step 2: Send PS1; inside Yaesu's required 1.0-2.0s window
    this.powerWakeTimer = setTimeout(() => {
      this.powerWakeTimer = null;
      if (!this.state.connected || this.state.powerOn) {
        this.powerWakePending = false;
        return;
      }
      this.writeRawImmediate(buildSetPowerSwitch(true));

      // Step 3: Wait ~1.8s for FT-710 boot, then probe PS; and ID;
      this.powerWakeTimer = setTimeout(() => {
        this.powerWakeTimer = null;
        if (!this.state.connected || this.state.powerOn) {
          this.powerWakePending = false;
          return;
        }
        this.writeRawImmediate('PS;');
        this.writeRawImmediate('ID;');

        // Step 4: Verify response within 3s; do not falsely report powerOn = true
        this.powerWakeVerifyTimer = setTimeout(() => {
          this.powerWakeVerifyTimer = null;
          this.powerWakePending = false;
          if (!this.state.powerOn) {
            this.state.lastError =
              'No response to CAT power-on (PS1;). Check DC power supply or press the radio front-panel power button.';
            this.pushCatLog('SYS', this.state.lastError);
            this.emitState();
          }
        }, 3000);
      }, 1800);
    }, 1300);
  }

  private persistActiveProfilePatch(patch: Partial<RadioProfile>): void {
    const idx = this.profiles.findIndex((p) => p.id === this.activeProfileId);
    if (idx === -1) return;
    this.profiles[idx] = validateProfilePatch(this.profiles[idx], patch);
    this.emit('profiles', this.profiles);
    void saveProfiles(this.profiles).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.pushCatLog('SYS', `Failed to persist timer settings: ${msg}`);
    });
  }

  public recordHeartbeat(clientId: string): void {
    if (!this.pttOwnerClientId || this.pttOwnerClientId === clientId) {
      this.lastHeartbeatMs = Date.now();
    }
  }

  public handleClientDisconnect(clientId: string, remainingClients: number): void {
    if (this.pttOwnerClientId === clientId && (this.state.txActive || this.state.moxActive)) {
      this.forceEmergencyUnkey('PTT-owning WebSocket client disconnected');
      this.state.pttWatchdogTripped = true;
      this.emitState();
    }
    if (remainingClients === 0 && this.audioBridge.isActive()) {
      this.audioBridge.stop();
      this.emitState();
    }
  }

  private setHardwarePttLines(keyDown: boolean): void {
    const profile = this.getActiveProfile();
    if (!this.standardSerial || !this.standardSerial.isOpen) return;
    if (profile.pttKeyingPin === 'RTS') {
      this.standardSerial.set({ rts: keyDown }, (err) => {
        if (err) this.pushCatLog('SYS', `RTS keying error: ${err.message}`);
      });
    } else if (profile.pttKeyingPin === 'DTR') {
      this.standardSerial.set({ dtr: keyDown }, (err) => {
        if (err) this.pushCatLog('SYS', `DTR keying error: ${err.message}`);
      });
    }
  }

  private forceEmergencyUnkey(reason: string): void {
    this.pttOwnerClientId = null;
    this.txStartedAtMs = null;
    this.audioBridge.setTxEnabled(false);
    this.setHardwarePttLines(false);
    this.writeRawImmediate('MX0;');
    this.writeRawImmediate('TX0;');
    this.state.txActive = false;
    this.state.moxActive = false;
    this.state.txElapsedSec = 0;
    this.state.poMeterRaw = 0;
    this.state.poWatts = 0;
    this.state.swrRaw = 0;
    this.state.swrRatio = 1.0;
    this.state.alcRaw = 0;
    this.pushCatLog('SYS', `SAFETY UNKEY: ${reason}`);
  }

  public enqueueCommand(frame: string, isPoll = false): void {
    if (isPoll && this.commandQueue.includes(frame)) return;
    if (isPoll && this.commandQueue.length > 10) return;
    this.commandQueue.push(frame);
  }

  private writeRawImmediate(frame: string, quiet = false): void {
    if (!RAW_CAT_REGEX.test(frame)) return;
    const isMeterPoll =
      frame === 'SM0;' || frame === 'BY;' || frame === 'RI0;' || frame.startsWith('RM');
    if (!isMeterPoll && !quiet) {
      this.pushCatLog('TX', frame);
    }

    if (this.virtualRig) {
      this.virtualRig.write(frame);
    } else if (this.enhancedSerial && this.enhancedSerial.isOpen) {
      this.enhancedSerial.write(frame, 'ascii', (err) => {
        if (err) {
          this.state.lastError = `CAT write error: ${err.message}`;
          this.state.connected = false;
          this.pushCatLog('SYS', this.state.lastError);
          this.emitState();
        }
      });
    }
  }

  private handleIncomingSerialText(text: string): void {
    this.serialRxBuf += text;
    let idx = this.serialRxBuf.indexOf(';');
    while (idx !== -1) {
      const frame = this.serialRxBuf.slice(0, idx + 1).trim();
      this.serialRxBuf = this.serialRxBuf.slice(idx + 1);
      if (frame.length >= 2) {
        this.handleCatFrame(frame);
      }
      idx = this.serialRxBuf.indexOf(';');
    }
    if (this.serialRxBuf.length > 512) {
      this.serialRxBuf = '';
    }
  }

  private handleCatFrame(frame: string): void {
    const isMeter =
      frame.startsWith('SM') ||
      frame.startsWith('RM') ||
      frame.startsWith('BY') ||
      frame.startsWith('RI');
    if (!isMeter) {
      this.pushCatLog('RX', frame);
    }

    // Handle ?; rejection fallback for ATU commands or empty memory scan slots
    if (frame === '?;') {
      if (this.memoryScanPendingCh !== null) {
        if (!this.memoryScanWaitingTag) {
          this.memoryChannels.delete(this.memoryScanPendingCh);
        }
        this.scanNextMemoryChannel();
        return;
      }
      if (Date.now() - this.lastAtuSendTs < 600 && this.pendingAtuFallbacks.length > 0) {
        const nextCmd = this.pendingAtuFallbacks.shift()!;
        this.lastAtuSendTs = Date.now();
        this.pushCatLog('SYS', `ATU command rejected (?;), trying fallback ${nextCmd}`);
        this.enqueueCommand(nextCmd);
        this.scheduleAtuReadback(250);
      }
      return;
    }

    // Handle Memory Read (MR) and Memory Tag (MT) responses
    if (frame.startsWith('MR')) {
      const parsed = parseMemoryReadFrame(frame, this.state.model);
      if (parsed) {
        if (parsed.empty) {
          this.memoryChannels.delete(parsed.channel);
          this.emitMemories();
          if (this.memoryScanPendingCh === parsed.channel) {
            this.scanNextMemoryChannel();
          }
        } else {
          const existing = this.memoryChannels.get(parsed.channel);
          this.memoryChannels.set(parsed.channel, {
            ...parsed,
            tag: existing?.tag || parsed.tag || '',
          });
          this.emitMemories();
          if (this.memoryScanPendingCh === parsed.channel) {
            this.memoryScanWaitingTag = true;
            if (this.memoryScanTimer) clearTimeout(this.memoryScanTimer);
            this.enqueueCommand(buildReadMemoryTag(parsed.channel, this.state.model));
            this.memoryScanTimer = setTimeout(() => {
              this.scanNextMemoryChannel();
            }, 300);
          }
        }
      } else if (this.memoryScanPendingCh !== null) {
        this.scanNextMemoryChannel();
      }
      return;
    }

    if (frame.startsWith('MT')) {
      const parsed = parseMemoryTagFrame(frame, this.state.model);
      if (parsed) {
        const existing = this.memoryChannels.get(parsed.channel);
        if (existing) {
          existing.tag = parsed.tag;
          this.memoryChannels.set(parsed.channel, existing);
          this.emitMemories();
        }
        if (this.memoryScanPendingCh === parsed.channel) {
          this.scanNextMemoryChannel();
        }
      }
      return;
    }

    // Learn exact P1/P2 prefix from radio's AC answer (e.g. AC001;, AC101;, AC020;)
    if (frame.startsWith('AC') && frame.length >= 6) {
      const p1 = frame[2];
      const p2 = frame[3];
      if ((p1 === '0' || p1 === '1') && (p2 === '0' || p2 === '2')) {
        this.atuPrefix = `${p1}${p2}`;
        this.atuPrefixLearned = true;
      }
    }

    const wasTuning = this.state.atuState === 'tuning';
    const prevHeadType = this.state.ftx1HeadType;
    const prevPowerOn = this.state.powerOn;
    const prevRxBusy = this.state.rxBusy;
    const prevBand = getRepeaterBandFromHz(this.state.vfoAHz)?.id ?? null;
    const patch = parseCatResponse(frame, this.state);

    // If the transceiver was marked OFF and any valid live response (other than PS0;) arrives,
    // the radio has been powered back on (either via FT-710 PS1; or manually on the front panel).
    if (!prevPowerOn && frame !== 'PS0;' && patch) {
      this.clearPowerWakeTimers();
      this.state.powerOn = true;
      this.state.lastError = null;
      this.state.autoPowerOffTriggered = false;
      this.lastActivityMs = Date.now();
      this.pushCatLog('SYS', 'Transceiver power detected — synchronizing CAT state...');
      this.enqueueInitialSync(this.getActiveProfile());
    }

    if (patch) {
      Object.assign(this.state, patch);
      if (patch.rxBusy !== undefined) {
        this.syncAudioSquelchGate();
        if (patch.rxBusy !== prevRxBusy) {
          this.pushCatLog('RX', frame);
        }
      }
      if (patch.powerOn === false) {
        this.clearPowerWakeTimers();
        this.txStartedAtMs = null;
        this.state.txElapsedSec = 0;
        this.state.autoPowerOffRemainingSec = null;
        this.lastAutoOffBroadcastSec = null;
        this.cancelMemoryScan();
        this.audioBridge.stop();
      } else if (!prevPowerOn && patch.powerOn === true) {
        this.lastActivityMs = Date.now();
        this.state.autoPowerOffTriggered = false;
      }
      const nextBandInfo = getRepeaterBandFromHz(this.state.vfoAHz);
      if (nextBandInfo && nextBandInfo.id !== prevBand) {
        this.state.repeaterOffsetKHz = nextBandInfo.defaultOffsetKHz;
        const readOff = buildReadRepeaterOffset(this.state.model, nextBandInfo.id);
        if (readOff) this.enqueueCommand(readOff, true);
        this.enqueueCommand('OS0;', true);
        this.enqueueCommand('CT0;', true);
      }
      this.audioBridge.updateSynthHints(this.state.vfoAHz, this.state.dnrLevel);
      this.emitState();
      if (wasTuning && frame.startsWith('RI') && patch.atuState !== 'tuning') {
        this.enqueueCommand('AC;', true);
      }
      if (
        this.state.model === 'FTX-1' &&
        prevHeadType !== 'optima' &&
        this.state.ftx1HeadType === 'optima'
      ) {
        this.enqueueCommand('EX030704;', true);
      }
    }
  }

  private syncAudioSquelchGate(): void {
    const muted = this.state.squelchGateMode === 'auto' && !this.state.rxBusy;
    this.state.squelchMuted = muted;
    this.audioBridge.setSquelchMuted(muted);
  }

  private scheduleAtuReadback(delayMs = 220): void {
    if (this.atuReadbackTimer) {
      clearTimeout(this.atuReadbackTimer);
    }
    this.atuReadbackTimer = setTimeout(() => {
      this.atuReadbackTimer = null;
      if (!this.state.connected) return;
      this.enqueueCommand('AC;', true);
      if (this.state.model === 'FTX-1') {
        this.enqueueCommand('RI0;', true);
      }
    }, delayMs);
  }

  private emitState(): void {
    this.emit('state', this.getState());
  }

  public setAudioStreaming(enabled: boolean): RadioState {
    if (enabled) {
      this.audioBridge.start(this.getActiveProfile());
      this.audioBridge.setRxGain(this.state.rxAudioGain);
      this.audioBridge.setTxGain(this.state.txAudioGain);
      this.audioBridge.setTxEnabled(this.state.txActive);
      this.syncAudioSquelchGate();
      this.audioBridge.updateSynthHints(this.state.vfoAHz, this.state.dnrLevel);
      this.enqueueCommand(this.state.model === 'FTX-1' ? 'RI0;' : 'BY;', true);
    } else {
      this.audioBridge.stop();
    }
    this.emitState();
    return this.getState();
  }

  public executeAction(
    action: string,
    payload: Record<string, unknown>,
    clientId: string
  ): void {
    const profile = this.getActiveProfile();

    // Any operator control interaction resets the walk-away inactivity timer
    if (this.state.powerOn && action !== 'setRadioPower') {
      this.lastActivityMs = Date.now();
      if (this.state.autoPowerOffMinutes > 0) {
        const fullSec = this.state.autoPowerOffMinutes * 60;
        this.state.autoPowerOffRemainingSec = fullSec;
        this.lastAutoOffBroadcastSec = fullSec;
      }
    }

    switch (action) {
      case 'setFreqA': {
        const hz = Number(payload.hz);
        if (Number.isFinite(hz)) {
          this.enqueueCommand(buildSetFreqA(hz, profile.model));
          if (!this.state.aiEnabled) this.enqueueCommand('FA;');
        }
        break;
      }
      case 'setFreqB': {
        const hz = Number(payload.hz);
        if (Number.isFinite(hz)) {
          this.enqueueCommand(buildSetFreqB(hz, profile.model));
          if (!this.state.aiEnabled) this.enqueueCommand('FB;');
        }
        break;
      }
      case 'setMode': {
        const vfo = payload.vfo === 1 ? 1 : 0;
        const mode = String(payload.mode || '').toUpperCase() as RadioModeCode;
        this.enqueueCommand(buildSetMode(vfo, mode));
        if (!this.state.aiEnabled) this.enqueueCommand(`MD${vfo};`);
        break;
      }
      case 'setPower': {
        const watts = Number(payload.watts);
        if (Number.isFinite(watts)) {
          this.enqueueCommand(buildSetPower(watts, profile.model, profile.ftx1HeadType));
          if (!this.state.aiEnabled) this.enqueueCommand('PC;');
        }
        break;
      }
      case 'setFilterWidth': {
        const code = Number(payload.code);
        if (Number.isFinite(code)) {
          this.enqueueCommand(buildSetFilterWidth(code, 0, profile.model));
          if (!this.state.aiEnabled) this.enqueueCommand('SH0;');
        }
        break;
      }
      case 'setNarrow': {
        const enabled = Boolean(payload.enabled);
        this.enqueueCommand(`NA0${enabled ? '1' : '0'};`);
        if (!this.state.aiEnabled) this.enqueueCommand('NA0;');
        break;
      }
      case 'setIfShift': {
        const hz = Number(payload.hz);
        if (Number.isFinite(hz)) {
          this.enqueueCommand(buildSetIfShift(hz, 0, profile.model));
          if (!this.state.aiEnabled) this.enqueueCommand('IS0;');
        }
        break;
      }
      case 'setAutoNotch': {
        const enabled = Boolean(payload.enabled);
        this.enqueueCommand(`BC0${enabled ? '1' : '0'};`);
        if (!this.state.aiEnabled) this.enqueueCommand('BC0;');
        break;
      }
      case 'setManualNotch': {
        const enabled = Boolean(payload.enabled);
        this.enqueueCommand(`BP00${enabled ? '001' : '000'};`);
        if (!this.state.aiEnabled) this.enqueueCommand('BP00;');
        break;
      }
      case 'setManualNotchHz': {
        const hz = Number(payload.hz);
        if (Number.isFinite(hz)) {
          const val10 = Math.max(1, Math.min(320, Math.round(hz / 10)));
          this.enqueueCommand(`BP01${padNumber(val10, 3)};`);
          if (!this.state.aiEnabled) this.enqueueCommand('BP01;');
        }
        break;
      }
      case 'setDnr': {
        const level = Number(payload.level);
        if (Number.isFinite(level)) {
          for (const cmd of buildSetDnr(level, profile.model, 0)) {
            this.enqueueCommand(cmd);
          }
          if (!this.state.aiEnabled) this.enqueueCommand('RL0;');
        }
        break;
      }
      case 'setNb': {
        const level = Math.max(0, Math.min(10, Math.round(Number(payload.level) || 0)));
        this.enqueueCommand(`NL0${padNumber(level, 3)};`);
        if (!this.state.aiEnabled) this.enqueueCommand('NL0;');
        break;
      }
      case 'setPreamp': {
        const val = Number(payload.value);
        if (val === 0 || val === 1 || val === 2) {
          this.enqueueCommand(`PA0${val};`);
          if (!this.state.aiEnabled) this.enqueueCommand('PA0;');
        }
        break;
      }
      case 'setAttenuator': {
        const maxAtt = profile.model === 'FTX-1' ? 1 : 3;
        const val = Math.max(0, Math.min(maxAtt, Math.round(Number(payload.value) || 0)));
        this.enqueueCommand(`RA0${val};`);
        if (!this.state.aiEnabled) this.enqueueCommand('RA0;');
        break;
      }
      case 'setAgc': {
        const val = Math.max(0, Math.min(4, Math.round(Number(payload.value) || 0)));
        this.enqueueCommand(`GT0${val};`);
        if (!this.state.aiEnabled) this.enqueueCommand('GT0;');
        break;
      }
      case 'setAtu': {
        const requested = payload.mode === 'off' || payload.mode === 'on' || payload.mode === 'tune'
          ? payload.mode
          : 'tune';
        // Clicking ATU Tune while already tuning stops the tune cycle cleanly
        const effectiveMode =
          requested === 'tune' && this.state.atuState === 'tuning' ? 'off' : requested;

        if (this.atuTuneStepTimer) {
          clearTimeout(this.atuTuneStepTimer);
          this.atuTuneStepTimer = null;
        }

        const primaryPrefix = this.atuPrefix;
        const altPrefix = `${primaryPrefix[0] === '0' ? '1' : '0'}${primaryPrefix[1]}`;

        if (effectiveMode === 'tune') {
          const primaryTuneCode: '2' | '3' = profile.model === 'FTDX-3000' ? '2' : '3';
          const fallbackTuneCode: '2' | '3' = primaryTuneCode === '2' ? '3' : '2';
          const tunePrimary = buildSetAtu('tune', profile.model, primaryPrefix, primaryTuneCode);
          this.pendingAtuFallbacks = [
            buildSetAtu('tune', profile.model, primaryPrefix, fallbackTuneCode),
            ...(profile.model === 'FTX-1'
              ? [
                  buildSetAtu('tune', profile.model, altPrefix, '3'),
                  buildSetAtu('tune', profile.model, altPrefix, '2'),
                ]
              : []),
          ];

          // Yaesu transceivers require the ATU to be ON before accepting a Tune Start command
          if (this.state.atuState === 'off' && primaryPrefix[1] === '0') {
            this.lastAtuSendTs = Date.now();
            this.enqueueCommand(buildSetAtu('on', profile.model, primaryPrefix));
            this.atuTuneStepTimer = setTimeout(() => {
              this.atuTuneStepTimer = null;
              this.lastAtuSendTs = Date.now();
              this.enqueueCommand(tunePrimary);
              this.scheduleAtuReadback(300);
            }, 180);
          } else {
            this.lastAtuSendTs = Date.now();
            this.enqueueCommand(tunePrimary);
            this.scheduleAtuReadback(300);
          }
        } else {
          const cmd = buildSetAtu(effectiveMode, profile.model, primaryPrefix);
          this.pendingAtuFallbacks =
            profile.model === 'FTX-1'
              ? [buildSetAtu(effectiveMode, profile.model, altPrefix)]
              : [];
          this.lastAtuSendTs = Date.now();
          this.enqueueCommand(cmd);
          this.scheduleAtuReadback(200);
        }
        break;
      }
      case 'setAntenna': {
        if (profile.model === 'FTDX-3000') {
          const rawPort = Number(payload.port);
          const port: 1 | 2 | 3 = rawPort === 3 ? 3 : rawPort === 2 ? 2 : 1;
          this.enqueueCommand(buildSetAntenna(port, 'FTDX-3000'));
          this.enqueueCommand('AN0;');
          this.scheduleAtuReadback(200);
          break;
        }
        if (profile.model !== 'FTX-1' || this.state.ftx1HeadType !== 'optima') {
          break;
        }
        const port = Number(payload.port) === 2 ? 2 : 1;
        this.enqueueCommand(buildSetAntenna(port, 'FTX-1'));
        // Confirm active antenna and refresh per-antenna ATU state after relay settles
        this.enqueueCommand('EX030704;');
        this.scheduleAtuReadback(200);
        break;
      }
      case 'setRepeaterShift': {
        const shift: RepeaterShift =
          payload.shift === 'plus' || payload.shift === 'minus' ? payload.shift : 'simplex';
        this.enqueueCommand(buildSetRepeaterShift(shift, 0));
        this.state.repeaterShift = shift;

        // Automatically apply standard band-plan offset (or custom offset if provided) on 10m/6m/2m/70cm
        if (shift !== 'simplex') {
          const bandInfo = getRepeaterBandFromHz(this.state.vfoAHz);
          if (bandInfo) {
            const requestedOffset = Number(payload.offsetKHz);
            const targetOffset =
              Number.isFinite(requestedOffset) && requestedOffset >= 0
                ? requestedOffset
                : bandInfo.defaultOffsetKHz;
            const offsetCmd = buildSetRepeaterOffset(profile.model, bandInfo.id, targetOffset);
            if (offsetCmd) {
              this.enqueueCommand(offsetCmd);
              this.state.repeaterOffsetKHz = targetOffset;
              const readOff = buildReadRepeaterOffset(profile.model, bandInfo.id);
              if (readOff && !this.state.aiEnabled) this.enqueueCommand(readOff);
            }
          }
        }
        if (!this.state.aiEnabled) this.enqueueCommand('OS0;');
        this.emitState();
        break;
      }
      case 'setRepeaterOffset': {
        const offsetKHz = Number(payload.offsetKHz);
        const bandInfo = getRepeaterBandFromHz(this.state.vfoAHz);
        if (bandInfo && Number.isFinite(offsetKHz) && offsetKHz >= 0) {
          const clamped = Math.max(
            0,
            Math.min(bandInfo.maxOffsetKHz, Math.round(offsetKHz / bandInfo.stepKHz) * bandInfo.stepKHz)
          );
          const cmd = buildSetRepeaterOffset(profile.model, bandInfo.id, clamped);
          if (cmd) {
            this.enqueueCommand(cmd);
            this.state.repeaterOffsetKHz = clamped;
            const readOff = buildReadRepeaterOffset(profile.model, bandInfo.id);
            if (readOff && !this.state.aiEnabled) this.enqueueCommand(readOff);
            this.emitState();
          }
        }
        break;
      }
      case 'setToneMode': {
        const requested = String(payload.mode || 'off');
        let mode: ToneMode =
          requested === 'enc' || requested === 'tsq' || requested === 'dcs' ? requested : 'off';
        if (profile.model !== 'FTX-1' && mode === 'dcs') {
          mode = 'off';
        }
        this.enqueueCommand(buildSetToneMode(mode, profile.model, 0));
        this.state.toneMode = mode;
        if (!this.state.aiEnabled) this.enqueueCommand('CT0;');
        this.emitState();
        break;
      }
      case 'setCtcssIndex': {
        const idx = Math.max(0, Math.min(49, Math.round(Number(payload.index) || 0)));
        this.enqueueCommand(buildSetCtcssIndex(idx, 0));
        this.state.ctcssIndex = idx;
        if (!this.state.aiEnabled) this.enqueueCommand('CN00;');
        this.emitState();
        break;
      }
      case 'setDcsIndex': {
        if (profile.model !== 'FTX-1') break;
        const idx = Math.max(0, Math.min(103, Math.round(Number(payload.index) || 0)));
        this.enqueueCommand(buildSetDcsIndex(idx, 0));
        this.state.dcsIndex = idx;
        if (!this.state.aiEnabled) this.enqueueCommand('CN01;');
        this.emitState();
        break;
      }
      case 'toggleVfoMemory': {
        const target: 'vfo' | 'memory' =
          payload.mode === 'vfo' || payload.mode === 'memory'
            ? payload.mode
            : this.state.vfoMemoryMode === 'vfo'
              ? 'memory'
              : 'vfo';
        this.enqueueCommand(buildSetVfoMemoryMode(target, profile.model));
        this.state.vfoMemoryMode = target;
        if (profile.model === 'FTX-1') this.enqueueCommand('VM0;');
        this.enqueueCommand('MC;');
        this.enqueueCommand('FA;');
        this.enqueueCommand('MD0;');
        this.enqueueCommand('OS0;');
        this.enqueueCommand('CT0;');
        this.emitState();
        break;
      }
      case 'recallMemory': {
        const ch = Math.max(1, Math.min(99, Math.round(Number(payload.channel) || 1)));
        if (profile.model === 'FTX-1' && this.state.vfoMemoryMode !== 'memory') {
          this.enqueueCommand(buildSetVfoMemoryMode('memory', profile.model));
        }
        this.enqueueCommand(buildSelectMemoryChannel(ch, profile.model));
        this.state.vfoMemoryMode = 'memory';
        this.state.memoryChannel = ch;
        if (profile.model === 'FTX-1') this.enqueueCommand('VM0;');
        this.enqueueCommand('MC;');
        this.enqueueCommand('FA;');
        this.enqueueCommand('MD0;');
        this.enqueueCommand('OS0;');
        this.enqueueCommand('CT0;');
        this.enqueueCommand('CN00;');
        if (profile.model === 'FTX-1') this.enqueueCommand('CN01;');
        this.emitState();
        break;
      }
      case 'stepMemory': {
        const dir = payload.direction === 'down' ? '1' : '0';
        if (profile.model === 'FTX-1' && this.state.vfoMemoryMode !== 'memory') {
          this.enqueueCommand(buildSetVfoMemoryMode('memory', profile.model));
        }
        this.enqueueCommand(`CH${dir};`);
        this.state.vfoMemoryMode = 'memory';
        this.enqueueCommand('MC;');
        this.enqueueCommand('FA;');
        this.enqueueCommand('MD0;');
        this.enqueueCommand('OS0;');
        this.enqueueCommand('CT0;');
        this.emitState();
        break;
      }
      case 'scanMemories': {
        const start = Number(payload.start) || 1;
        const end = Number(payload.end) || 25;
        this.startMemoryScan(start, end);
        break;
      }
      case 'cancelMemoryScan': {
        this.cancelMemoryScan();
        break;
      }
      case 'writeMemory': {
        const ch = Math.max(1, Math.min(99, Math.round(Number(payload.channel) || 1)));
        const freqHz = Number.isFinite(Number(payload.frequencyHz))
          ? Number(payload.frequencyHz)
          : this.state.vfoAHz;
        const mode = (
          typeof payload.mode === 'string' && payload.mode.length === 1
            ? payload.mode.toUpperCase()
            : this.state.modeA
        ) as RadioModeCode;
        const shift: RepeaterShift =
          payload.shift === 'plus' || payload.shift === 'minus' || payload.shift === 'simplex'
            ? payload.shift
            : this.state.repeaterShift;
        const toneMode: ToneMode =
          payload.toneMode === 'enc' ||
          payload.toneMode === 'tsq' ||
          payload.toneMode === 'dcs' ||
          payload.toneMode === 'off'
            ? payload.toneMode
            : this.state.toneMode;
        const tag = typeof payload.tag === 'string' ? payload.tag.trim() : '';

        this.enqueueCommand(buildWriteMemoryChannel(ch, freqHz, mode, toneMode, shift, profile.model));
        if (tag.length > 0) {
          this.enqueueCommand(buildWriteMemoryTag(ch, tag, profile.model));
        }
        // Optimistically cache + read back from radio to confirm
        this.memoryChannels.set(ch, {
          channel: ch,
          frequencyHz: freqHz,
          mode,
          shift,
          toneMode,
          tag,
        });
        this.emitMemories();
        this.enqueueCommand(buildReadMemoryChannel(ch, profile.model));
        this.enqueueCommand(buildReadMemoryTag(ch, profile.model));
        break;
      }
      case 'setSplit': {
        const enabled = Boolean(payload.enabled);
        for (const cmd of buildSetSplit(enabled, profile.model)) {
          this.enqueueCommand(cmd);
        }
        break;
      }
      case 'quickSplit': {
        const offsetHz = Number(payload.offsetHz) || 5000;
        const targetB = this.state.vfoAHz + offsetHz;
        this.enqueueCommand(buildSetFreqB(targetB, profile.model));
        this.enqueueCommand(buildSetMode(1, this.state.modeA));
        for (const cmd of buildSetSplit(true, profile.model)) {
          this.enqueueCommand(cmd);
        }
        break;
      }
      case 'copyAToB': {
        this.enqueueCommand('AB;');
        break;
      }
      case 'swapVfo': {
        this.enqueueCommand('SV;');
        break;
      }
      case 'selectBand': {
        const code = String(payload.code || '');
        if (/^\d{2}$/.test(code)) {
          this.enqueueCommand(buildSelectBand(code, profile.model));
          if (!this.state.aiEnabled) this.enqueueCommand('FA;');
        }
        break;
      }
      case 'setAfGain': {
        const v = Math.max(0, Math.min(255, Math.round(Number(payload.value) || 0)));
        this.enqueueCommand(`AG0${padNumber(v, 3)};`);
        break;
      }
      case 'setRfGain': {
        const v = Math.max(0, Math.min(255, Math.round(Number(payload.value) || 0)));
        this.enqueueCommand(`RG0${padNumber(v, 3)};`);
        break;
      }
      case 'setSquelch': {
        const maxSq = profile.model === 'FTX-1' ? 255 : 100;
        const v = Math.max(0, Math.min(maxSq, Math.round(Number(payload.value) || 0)));
        this.enqueueCommand(buildSetSquelch(v, profile.model, 0));
        this.state.squelch = v;
        if (!this.state.aiEnabled) this.enqueueCommand('SQ0;');
        this.enqueueCommand(profile.model === 'FTX-1' ? 'RI0;' : 'BY;', true);
        this.emitState();
        break;
      }
      case 'setSquelchGate': {
        const mode: SquelchGateMode = payload.mode === 'open' ? 'open' : 'auto';
        this.state.squelchGateMode = mode;
        this.syncAudioSquelchGate();
        this.persistActiveProfilePatch({ squelchGateMode: mode });
        const sqlCmd = profile.model === 'FTX-1' ? 'RI0;' : 'BY;';
        this.pushCatLog(
          'SYS',
          mode === 'auto'
            ? `RX Audio Squelch Gate set to Auto (${sqlCmd})`
            : 'RX Audio Squelch Gate set to Always Open (bypass)'
        );
        if (mode === 'auto') {
          this.enqueueCommand(sqlCmd, true);
        }
        this.emitState();
        break;
      }
      case 'setMicGain': {
        const v = Math.max(0, Math.min(100, Math.round(Number(payload.value) || 0)));
        this.enqueueCommand(`MG${padNumber(v, 3)};`);
        break;
      }
      case 'setRxAudioGain': {
        const pct = Math.max(0, Math.min(150, Math.round(Number(payload.percent) || 0)));
        this.state.rxAudioGain = pct;
        this.audioBridge.setRxGain(pct);
        this.emitState();
        break;
      }
      case 'setTxAudioGain': {
        const pct = Math.max(0, Math.min(150, Math.round(Number(payload.percent) || 0)));
        this.state.txAudioGain = pct;
        this.audioBridge.setTxGain(pct);
        this.emitState();
        break;
      }
      case 'setPtt': {
        const active = Boolean(payload.active);
        const mode = payload.mode === 'mox' ? 'mox' : 'ptt';
        if (active) {
          if (!this.state.powerOn) {
            break;
          }
          this.pttOwnerClientId = clientId;
          this.lastHeartbeatMs = Date.now();
          this.txStartedAtMs = Date.now();
          this.state.txElapsedSec = 0;
          this.state.pttWatchdogTripped = false;
          this.state.txTimeoutTripped = false;
          this.audioBridge.setTxEnabled(true);
          this.setHardwarePttLines(true);
          this.writeRawImmediate(mode === 'mox' ? 'MX1;' : 'TX1;');
        } else {
          this.pttOwnerClientId = null;
          this.txStartedAtMs = null;
          this.state.txElapsedSec = 0;
          this.audioBridge.setTxEnabled(false);
          this.setHardwarePttLines(false);
          this.writeRawImmediate('MX0;');
          this.writeRawImmediate('TX0;');
          this.emitState();
        }
        break;
      }
      case 'clearWatchdog': {
        this.state.pttWatchdogTripped = false;
        this.emitState();
        break;
      }
      case 'clearTxTimeout': {
        this.state.txTimeoutTripped = false;
        this.emitState();
        break;
      }
      case 'setTxTimeout': {
        const rawSec = Number(payload.seconds);
        const seconds =
          !Number.isFinite(rawSec) || rawSec <= 0
            ? 0
            : Math.max(10, Math.min(600, Math.round(rawSec)));
        this.state.txTimeoutSec = seconds;
        this.state.txTimeoutTripped = false;
        this.persistActiveProfilePatch({ txTimeoutSec: seconds });
        this.pushCatLog(
          'SYS',
          seconds > 0 ? `TX Time-Out Timer set to ${seconds}s` : 'TX Time-Out Timer disabled'
        );
        this.emitState();
        break;
      }
      case 'setRadioPower': {
        const on = Boolean(payload.on);
        if (on) {
          this.powerOnRadio();
        } else {
          this.powerOffRadio('Operator turned radio off', false);
        }
        break;
      }
      case 'setAutoPowerOff': {
        const rawMin = Number(payload.minutes);
        const minutes =
          !Number.isFinite(rawMin) || rawMin <= 0
            ? 0
            : Math.max(1, Math.min(480, Math.round(rawMin)));
        this.lastActivityMs = Date.now();
        this.state.autoPowerOffMinutes = minutes;
        this.state.autoPowerOffTriggered = false;
        this.state.autoPowerOffRemainingSec =
          minutes > 0 && this.state.powerOn ? minutes * 60 : null;
        this.lastAutoOffBroadcastSec = this.state.autoPowerOffRemainingSec;
        this.persistActiveProfilePatch({ autoPowerOffMinutes: minutes });
        this.pushCatLog(
          'SYS',
          minutes > 0
            ? `Walk-away auto power-off timer set to ${minutes} min`
            : 'Walk-away auto power-off timer disabled'
        );
        this.emitState();
        break;
      }
      case 'resetAutoPowerOff': {
        this.lastActivityMs = Date.now();
        if (this.state.autoPowerOffMinutes > 0 && this.state.powerOn) {
          const fullSec = this.state.autoPowerOffMinutes * 60;
          this.state.autoPowerOffRemainingSec = fullSec;
          this.lastAutoOffBroadcastSec = fullSec;
        }
        this.emitState();
        break;
      }
      case 'setAudioStream': {
        this.setAudioStreaming(Boolean(payload.enabled));
        break;
      }
      case 'rawCat': {
        const raw = String(payload.command || '').trim();
        if (RAW_CAT_REGEX.test(raw)) {
          this.enqueueCommand(raw);
        } else {
          this.pushCatLog('SYS', `Rejected invalid CAT frame: ${raw.slice(0, 32)}`);
        }
        break;
      }
      case 'reconnect': {
        if (this.activeProfileId) {
          void this.selectProfile(this.activeProfileId);
        }
        break;
      }
      default:
        break;
    }
  }
}
