import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type { RadioProfile } from './types.ts';

const ALSA_DEVICE_REGEX = /^(default|plughw:\d+(,\d+)?|hw:\d+(,\d+)?)$/;

export const AUDIO_FRAME_RX = 0x01;
export const AUDIO_FRAME_TX = 0x02;

/**
 * Bidirectional low-latency ALSA <-> WebSocket audio bridge.
 * Streams 20ms mono 16-bit LE PCM frames (320 samples @ 16kHz = 640 bytes/frame).
 * On Raspberry Pi 4 with USB Audio CODEC, uses native `arecord` and `aplay` with
 * 40ms ALSA hardware buffer time for sub-60ms end-to-end latency.
 * In virtual bench mode (or when ALSA hardware is absent), synthesizes a subtle
 * receiver audio monitor that tracks frequency, DNR, and TX muting.
 */
export class AudioBridge extends EventEmitter {
  public readonly sampleRate: number;
  private readonly frameSamples: number;
  private readonly frameBytes: number;
  private captureProc: ChildProcess | null = null;
  private playbackProc: ChildProcess | null = null;
  private virtualTimer: ReturnType<typeof setInterval> | null = null;
  private captureBuffer = Buffer.alloc(0);
  private rxGain = 0.85;
  private txGain = 0.75;
  private active = false;
  private txEnabled = false;
  private squelchMuted = false;
  private lastGateGain = 1.0;
  private backend: 'alsa-pcm' | 'virtual-synth' | 'idle' = 'idle';
  private synthPhase = 0;
  private synthFreqHz = 14_250_000;
  private synthDnr = 0;

  constructor(sampleRate = 16000) {
    super();
    this.sampleRate = sampleRate === 48000 ? 48000 : 16000;
    this.frameSamples = Math.round(this.sampleRate * 0.02); // 20ms frame
    this.frameBytes = this.frameSamples * 2; // S16_LE
  }

  public isActive(): boolean {
    return this.active;
  }

  public getBackend(): 'alsa-pcm' | 'virtual-synth' | 'idle' {
    return this.backend;
  }

  public setRxGain(percent: number): void {
    this.rxGain = Math.max(0, Math.min(1.5, percent / 100));
  }

  public setTxGain(percent: number): void {
    this.txGain = Math.max(0, Math.min(1.5, percent / 100));
  }

  public setTxEnabled(enabled: boolean): void {
    this.txEnabled = enabled;
  }

  public setSquelchMuted(muted: boolean): void {
    this.squelchMuted = muted;
  }

  public updateSynthHints(vfoAHz: number, dnrLevel: number): void {
    this.synthFreqHz = vfoAHz;
    this.synthDnr = dnrLevel;
  }

  public start(profile: RadioProfile): void {
    this.stop();
    this.active = true;

    if (profile.transport === 'serial') {
      const capDev = profile.alsaCaptureDevice;
      const playDev = profile.alsaPlaybackDevice;
      if (ALSA_DEVICE_REGEX.test(capDev) && ALSA_DEVICE_REGEX.test(playDev)) {
        const started = this.startAlsaProcesses(capDev, playDev);
        if (started) {
          this.backend = 'alsa-pcm';
          return;
        }
      }
    }

    this.startVirtualAudio();
  }

  private startAlsaProcesses(capDev: string, playDev: string, lowLatencyFlags = true): boolean {
    try {
      const baseArgs = [
        '-f',
        'S16_LE',
        '-c',
        '1',
        '-r',
        String(this.sampleRate),
        '-t',
        'raw',
      ];
      const timingArgs = lowLatencyFlags
        ? ['--buffer-time=40000', '--period-time=20000']
        : [];

      const capProc = spawn('arecord', ['-D', capDev, ...baseArgs, ...timingArgs], {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.captureProc = capProc;

      let capStderr = '';
      let capGotData = false;

      capProc.stderr?.on('data', (chunk: Buffer) => {
        capStderr += chunk.toString('utf8');
      });

      capProc.stdout?.on('data', (chunk: Buffer) => {
        if (!this.active || this.captureProc !== capProc) return;
        capGotData = true;
        this.captureBuffer = Buffer.concat([this.captureBuffer, chunk]);
        while (this.captureBuffer.length >= this.frameBytes) {
          const rawFrame = this.captureBuffer.subarray(0, this.frameBytes);
          this.captureBuffer = this.captureBuffer.subarray(this.frameBytes);
          const scaled = this.applyRxFrameGainAndGate(rawFrame);
          const packet = Buffer.allocUnsafe(1 + scaled.length);
          packet[0] = AUDIO_FRAME_RX;
          scaled.copy(packet, 1);
          this.emit('rx-frame', packet);
        }
      });

      capProc.on('error', (err) => {
        if (this.captureProc !== capProc) return;
        this.emit('error-message', `ALSA capture failed to start (${capDev}): ${err.message}`);
        if (this.active && this.backend === 'alsa-pcm') {
          this.stopAlsaOnly();
          this.startVirtualAudio();
        }
      });

      capProc.on('close', (code) => {
        if (!this.active || this.captureProc !== capProc) return;
        if (code !== 0) {
          const detail = capStderr.trim().split('\n').pop() || `exit code ${code}`;
          if (lowLatencyFlags && !capGotData) {
            this.stopAlsaOnly();
            this.startAlsaProcesses(capDev, playDev, false);
            return;
          }
          this.emit(
            'error-message',
            `ALSA RX capture error on ${capDev}: ${detail} — open Configure → USB Serial & ALSA Scan to bind your USB Audio CODEC.`
          );
          this.backend = 'idle';
        }
      });

      const playProc = spawn('aplay', ['-D', playDev, ...baseArgs, ...timingArgs], {
        shell: false,
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      this.playbackProc = playProc;

      let playStderr = '';
      playProc.stderr?.on('data', (chunk: Buffer) => {
        playStderr += chunk.toString('utf8');
      });

      playProc.on('error', (err) => {
        if (this.playbackProc !== playProc) return;
        this.emit('error-message', `ALSA TX playback failed to start (${playDev}): ${err.message}`);
        this.playbackProc = null;
      });

      playProc.on('close', (code) => {
        if (!this.active || this.playbackProc !== playProc) return;
        if (code !== 0) {
          const detail = playStderr.trim().split('\n').pop() || `exit code ${code}`;
          this.emit('error-message', `ALSA TX playback error on ${playDev}: ${detail}`);
        }
        this.playbackProc = null;
      });

      return true;
    } catch {
      this.stopAlsaOnly();
      return false;
    }
  }

  private startVirtualAudio(): void {
    this.backend = 'virtual-synth';
    let lastNoise = 0;

    this.virtualTimer = setInterval(() => {
      if (!this.active) return;
      const targetGate = this.squelchMuted && !this.txEnabled ? 0.0 : 1.0;
      const packet = Buffer.alloc(1 + this.frameBytes);
      packet[0] = AUDIO_FRAME_RX;

      if (targetGate === 0.0 && this.lastGateGain === 0.0) {
        this.emit('rx-frame', packet);
        return;
      }

      const dnrAtten = Math.max(0.25, 1 - this.synthDnr * 0.065);
      const hasBeacon = Math.abs((this.synthFreqHz % 100_000) - 50_000) < 2_500;
      const beaconTone = 620 + ((this.synthFreqHz % 1000) - 500) * 0.4;
      const baseGain = this.txEnabled ? 0.0 : this.rxGain;
      const nowSec = Date.now() / 1000;
      const cwKey = Math.sin(nowSec * 9) > 0.25 ? 1 : 0;
      const rampSamples = Math.min(64, this.frameSamples);
      const startGate = this.lastGateGain;

      for (let i = 0; i < this.frameSamples; i++) {
        // Soft low-pass HF atmospheric noise
        const white = (Math.random() * 2 - 1) * 0.06 * dnrAtten;
        lastNoise = lastNoise * 0.72 + white * 0.28;

        let sample = lastNoise;
        if (hasBeacon) {
          this.synthPhase += (2 * Math.PI * Math.max(250, Math.min(2200, beaconTone))) / this.sampleRate;
          sample += Math.sin(this.synthPhase) * 0.14 * cwKey;
        }

        const gate =
          startGate === targetGate
            ? targetGate
            : i < rampSamples
              ? startGate + ((targetGate - startGate) * i) / rampSamples
              : targetGate;
        const intVal = Math.max(-32767, Math.min(32767, Math.round(sample * baseGain * gate * 32767)));
        packet.writeInt16LE(intVal, 1 + i * 2);
      }

      this.lastGateGain = targetGate;
      this.emit('rx-frame', packet);
    }, 20);
  }

  public pushTxAudio(pcmPayload: Buffer): void {
    if (!this.active || !this.txEnabled) return;
    if (!this.playbackProc?.stdin || this.playbackProc.stdin.destroyed) return;
    const scaled = this.applyPcmGain(pcmPayload, this.txGain);
    try {
      this.playbackProc.stdin.write(scaled);
    } catch {
      // Ignore transient broken pipe during radio switch
    }
  }

  private applyRxFrameGainAndGate(input: Buffer): Buffer {
    const baseGain = this.txEnabled ? 0.05 : this.rxGain;
    const targetGate = this.squelchMuted && !this.txEnabled ? 0.0 : 1.0;

    // Fast path: steady-state muted -> emit zero-filled silent PCM frame
    if (targetGate === 0.0 && this.lastGateGain === 0.0) {
      return Buffer.alloc(input.length);
    }

    // Fast path: steady-state open -> apply normal RX gain
    if (targetGate === 1.0 && this.lastGateGain === 1.0) {
      return this.applyPcmGain(input, baseGain);
    }

    // Smooth ~4ms (64-sample) linear ramp on mute/unmute transitions to avoid headphone clicks
    const out = Buffer.allocUnsafe(input.length);
    const totalSamples = input.length >> 1;
    const rampSamples = Math.min(64, totalSamples);
    const startGate = this.lastGateGain;
    for (let s = 0; s < totalSamples; s++) {
      const gate =
        s < rampSamples
          ? startGate + ((targetGate - startGate) * s) / rampSamples
          : targetGate;
      const sample = input.readInt16LE(s * 2);
      const scaled = Math.max(-32767, Math.min(32767, Math.round(sample * baseGain * gate)));
      out.writeInt16LE(scaled, s * 2);
    }
    this.lastGateGain = targetGate;
    return out;
  }

  private applyPcmGain(input: Buffer, gain: number): Buffer {
    const out = Buffer.allocUnsafe(input.length);
    for (let i = 0; i + 1 < input.length; i += 2) {
      const sample = input.readInt16LE(i);
      const scaled = Math.max(-32767, Math.min(32767, Math.round(sample * gain)));
      out.writeInt16LE(scaled, i);
    }
    return out;
  }

  private stopAlsaOnly(): void {
    if (this.captureProc) {
      this.captureProc.kill('SIGTERM');
      this.captureProc = null;
    }
    if (this.playbackProc) {
      this.playbackProc.stdin?.end();
      this.playbackProc.kill('SIGTERM');
      this.playbackProc = null;
    }
    this.captureBuffer = Buffer.alloc(0);
  }

  public stop(): void {
    this.active = false;
    this.txEnabled = false;
    this.backend = 'idle';
    if (this.virtualTimer) {
      clearInterval(this.virtualTimer);
      this.virtualTimer = null;
    }
    this.stopAlsaOnly();
  }
}
