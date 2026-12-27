import { EventEmitter } from 'node:events';
import { SerialPort } from 'serialport';
import { AudioBridge } from './audioBridge.ts';
import {
  buildSetAntenna,
  buildSetAtu,
  buildSetDnr,
  buildSetFilterWidth,
  buildSetFreqA,
  buildSetFreqB,
  buildSetIfShift,
  buildSetMode,
  buildSetPower,
  getFilterWidthLabel,
  padNumber,
  parseCatResponse,
} from './catProtocol.ts';
import { loadProfiles, saveProfiles, validateProfilePatch } from './configStore.ts';
import type { CatLogEntry, RadioModeCode, RadioProfile, RadioState } from './types.ts';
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
    return {
      profileId: profile.id,
      model: profile.model,
      ftx1HeadType: profile.ftx1HeadType,
      transport: profile.transport,
      connected: false,
      radioId: isFtx1 ? '0840' : '0800',
      firmwareVersion: isFtx1 ? '01.12' : '01.09',
      aiEnabled: profile.autoInformation,
      vfoAHz: isFtx1 ? 14_250_000 : 7_074_000,
      vfoBHz: isFtx1 ? 144_200_000 : 7_185_000,
      modeA: isFtx1 ? '2' : 'C',
      modeB: isFtx1 ? 'H' : '1',
      split: false,
      txOnSub: false,
      rfPowerWatts: isFtx1 && profile.ftx1HeadType === 'field' ? 10 : 50,
      maxPowerWatts: maxW,
      minPowerWatts: 5,
      filterWidthCode: 13,
      filterWidthLabel: getFilterWidthLabel(isFtx1 ? '2' : 'C', 13),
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
      afGain: 148,
      rfGain: 255,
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
    this.state = this.createInitialState(profile);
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
      'AG0;',
      'RG0;',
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
      if (this.state.txActive) {
        this.enqueueCommand('RM5;', true); // PO
        this.enqueueCommand('RM6;', true); // SWR
        this.enqueueCommand('RM4;', true); // ALC
      } else {
        this.enqueueCommand('SM0;', true); // S-Meter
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

      // Refresh VDD voltage, ATU state, and Optima HF antenna selection every ~4s
      if (this.pollTick % 24 === 0) {
        this.enqueueCommand('RM8;', true);
        this.enqueueCommand('AC;', true);
        if (this.state.model === 'FTX-1' && this.state.ftx1HeadType === 'optima') {
          this.enqueueCommand('EX030704;', true);
        }
      }
    }, 150);
  }

  private startWatchdog(): void {
    this.watchdogTimer = setInterval(() => {
      if (!this.state.txActive && !this.state.moxActive) return;
      const age = Date.now() - this.lastHeartbeatMs;
      if (age > PTT_WATCHDOG_TIMEOUT_MS) {
        this.forceEmergencyUnkey(`Dead-man's switch triggered (heartbeat silent for ${age} ms)`);
        this.state.pttWatchdogTripped = true;
        this.emit('watchdog', { ageMs: age });
        this.emitState();
      }
    }, 150);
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
    this.audioBridge.setTxEnabled(false);
    this.setHardwarePttLines(false);
    this.writeRawImmediate('MX0;');
    this.writeRawImmediate('TX0;');
    this.state.txActive = false;
    this.state.moxActive = false;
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

  private writeRawImmediate(frame: string): void {
    if (!RAW_CAT_REGEX.test(frame)) return;
    const isMeterPoll = frame === 'SM0;' || frame.startsWith('RM');
    if (!isMeterPoll) {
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
    const isMeter = frame.startsWith('SM') || frame.startsWith('RM');
    if (!isMeter) {
      this.pushCatLog('RX', frame);
    }

    // Handle ?; rejection fallback for ATU commands (e.g. P1=0 vs P1=1 or P3=3 vs P3=2)
    if (frame === '?;') {
      if (Date.now() - this.lastAtuSendTs < 600 && this.pendingAtuFallbacks.length > 0) {
        const nextCmd = this.pendingAtuFallbacks.shift()!;
        this.lastAtuSendTs = Date.now();
        this.pushCatLog('SYS', `ATU command rejected (?;), trying fallback ${nextCmd}`);
        this.enqueueCommand(nextCmd);
        this.scheduleAtuReadback(250);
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
    const patch = parseCatResponse(frame, this.state);
    if (patch) {
      Object.assign(this.state, patch);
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
      this.audioBridge.updateSynthHints(this.state.vfoAHz, this.state.dnrLevel);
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
          this.enqueueCommand(buildSetFilterWidth(code, 0));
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
          this.enqueueCommand(buildSetIfShift(hz, 0));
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
          const tunePrimary = buildSetAtu('tune', profile.model, primaryPrefix, '3');
          this.pendingAtuFallbacks = [
            buildSetAtu('tune', profile.model, primaryPrefix, '2'),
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
        if (profile.model !== 'FTX-1' || this.state.ftx1HeadType !== 'optima') {
          break;
        }
        const port = Number(payload.port) === 2 ? 2 : 1;
        this.enqueueCommand(buildSetAntenna(port));
        // Confirm active antenna and refresh per-antenna ATU state after relay settles
        this.enqueueCommand('EX030704;');
        this.scheduleAtuReadback(200);
        break;
      }
      case 'setSplit': {
        const enabled = Boolean(payload.enabled);
        this.enqueueCommand(`ST${enabled ? '1' : '0'};`);
        this.enqueueCommand(`FT${enabled ? '1' : '0'};`);
        break;
      }
      case 'quickSplit': {
        const offsetHz = Number(payload.offsetHz) || 5000;
        const targetB = this.state.vfoAHz + offsetHz;
        this.enqueueCommand(buildSetFreqB(targetB, profile.model));
        this.enqueueCommand(buildSetMode(1, this.state.modeA));
        this.enqueueCommand('ST1;');
        this.enqueueCommand('FT1;');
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
          this.enqueueCommand(`BS0${code};`);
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
          this.pttOwnerClientId = clientId;
          this.lastHeartbeatMs = Date.now();
          this.state.pttWatchdogTripped = false;
          this.audioBridge.setTxEnabled(true);
          this.setHardwarePttLines(true);
          this.writeRawImmediate(mode === 'mox' ? 'MX1;' : 'TX1;');
        } else {
          this.pttOwnerClientId = null;
          this.audioBridge.setTxEnabled(false);
          this.setHardwarePttLines(false);
          this.writeRawImmediate('MX0;');
          this.writeRawImmediate('TX0;');
        }
        break;
      }
      case 'clearWatchdog': {
        this.state.pttWatchdogTripped = false;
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
