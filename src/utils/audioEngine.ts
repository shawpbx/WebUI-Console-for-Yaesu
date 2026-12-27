const AUDIO_FRAME_RX = 0x01;
const AUDIO_FRAME_TX = 0x02;

/**
 * Low-latency Web Audio bidirectional PCM engine for browser <-> Raspberry Pi ALSA bridge.
 */
export class WebRigAudioEngine {
  private ctx: AudioContext | null = null;
  private rxGainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private nextPlayTime = 0;
  private sampleRate = 16000;
  private rxGain = 0.85;
  private txGain = 0.75;
  private rxRms = 0;
  private txRms = 0;

  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private txActive = false;
  private onTxFrame: ((packet: Uint8Array<ArrayBuffer>) => void) | null = null;

  public async start(
    sampleRate: number,
    onTxFrame: (packet: Uint8Array<ArrayBuffer>) => void
  ): Promise<void> {
    this.sampleRate = sampleRate === 48000 ? 48000 : 16000;
    this.onTxFrame = onTxFrame;

    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.rxGainNode = this.ctx.createGain();
      this.rxGainNode.gain.value = this.rxGain;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.72;
      this.rxGainNode.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.nextPlayTime = this.ctx.currentTime + 0.04;
  }

  public async enableMic(): Promise<{ ok: boolean; error?: string }> {
    if (this.micStream) return { ok: true };
    if (!this.ctx) return { ok: false, error: 'Start RX audio first' };
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return {
        ok: false,
        error:
          'Browser microphone requires HTTPS (or localhost). RX audio works over HTTP; enable HTTPS or Tailscale HTTPS to transmit voice.',
      };
    }
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      });
      this.micSource = this.ctx.createMediaStreamSource(this.micStream);
      this.micProcessor = this.ctx.createScriptProcessor(1024, 1, 1);

      const inputRate = this.ctx.sampleRate;
      const ratio = inputRate / this.sampleRate;

      this.micProcessor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          const s = input[i] * this.txGain;
          sumSq += s * s;
        }
        this.txRms = Math.min(1, Math.sqrt(sumSq / input.length) * 2.5);

        if (!this.txActive || !this.onTxFrame) return;

        const outLen = Math.max(1, Math.floor(input.length / ratio));
        const packet = new Uint8Array(1 + outLen * 2);
        packet[0] = AUDIO_FRAME_TX;
        const view = new DataView(packet.buffer, 1);

        for (let i = 0; i < outLen; i++) {
          const srcIdx = Math.min(input.length - 1, Math.floor(i * ratio));
          const val = Math.max(-1, Math.min(1, input[srcIdx] * this.txGain));
          view.setInt16(i * 2, Math.round(val * 32767), true);
        }
        this.onTxFrame(packet);
      };

      // Route through silent gain so ScriptProcessor runs without local mic feedback
      const silent = this.ctx.createGain();
      silent.gain.value = 0;
      this.micSource.connect(this.micProcessor);
      this.micProcessor.connect(silent);
      silent.connect(this.ctx.destination);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Microphone permission denied',
      };
    }
  }

  public setRxGain(percent: number): void {
    this.rxGain = Math.max(0, Math.min(1.5, percent / 100));
    if (this.rxGainNode && this.ctx) {
      this.rxGainNode.gain.setTargetAtTime(this.rxGain, this.ctx.currentTime, 0.015);
    }
  }

  public setTxGain(percent: number): void {
    this.txGain = Math.max(0, Math.min(1.5, percent / 100));
  }

  public setTxActive(active: boolean): void {
    this.txActive = active;
  }

  public handleIncomingPacket(buffer: ArrayBuffer): void {
    if (!this.ctx || !this.rxGainNode) return;
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 3 || bytes[0] !== AUDIO_FRAME_RX) return;

    const sampleCount = Math.floor((bytes.length - 1) / 2);
    if (sampleCount <= 0) return;

    const view = new DataView(buffer, 1);
    const audioBuf = this.ctx.createBuffer(1, sampleCount, this.sampleRate);
    const channel = audioBuf.getChannelData(0);

    let sumSq = 0;
    for (let i = 0; i < sampleCount; i++) {
      const f = view.getInt16(i * 2, true) / 32768;
      channel[i] = f;
      sumSq += f * f;
    }
    this.rxRms = Math.min(1, Math.sqrt(sumSq / sampleCount) * 3.2);

    const src = this.ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(this.rxGainNode);

    const now = this.ctx.currentTime;
    // Keep jitter buffer tight (35ms - 120ms) for snappy remote CW/SSB break-in
    if (this.nextPlayTime < now + 0.01 || this.nextPlayTime > now + 0.16) {
      this.nextPlayTime = now + 0.035;
    }
    src.start(this.nextPlayTime);
    this.nextPlayTime += audioBuf.duration;
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public getLevels(): { rx: number; tx: number } {
    return { rx: this.rxRms, tx: this.txRms };
  }

  public stop(): void {
    this.txActive = false;
    this.rxRms = 0;
    this.txRms = 0;
    if (this.micProcessor) {
      this.micProcessor.disconnect();
      this.micProcessor = null;
    }
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) track.stop();
      this.micStream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.rxGainNode = null;
      this.analyser = null;
    }
  }
}
