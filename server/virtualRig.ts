import { EventEmitter } from 'node:events';
import { BAND_SELECT_MAP, padNumber } from './catProtocol.ts';
import type { MemoryChannel, RadioModeCode, RadioProfile, RepeaterShift, ToneMode } from './types.ts';

/**
 * Protocol-accurate Yaesu CAT Virtual Bench Transceiver for FT-710 and FTX-1.
 * Speaks real semicolon-terminated Yaesu ASCII CAT frames including AI1; auto-information,
 * meters (SM0;/RM1;-RM8;), ATU tuning cycles, and dual VFO state when no physical USB radio
 * is plugged into the host (e.g. cloud preview or bench testing).
 */
export class VirtualYaesuRig extends EventEmitter {
  private profile: RadioProfile;
  private vfoA: number;
  private vfoB: number;
  private modeA: RadioModeCode;
  private modeB: RadioModeCode;
  private powerWatts: number;
  private powerOn = true;
  private aiEnabled = false;
  private split = false;
  private txOnSub = false;
  private txActive = false;
  private moxActive = false;
  private filterCode = 13; // 2400 Hz
  private narrow = false;
  private ifShift = 0;
  private autoNotch = false;
  private manualNotch = false;
  private manualNotchFreq10 = 100; // 1000 Hz
  private dnrLevel = 0;
  private nbLevel = 0;
  private preamp: 0 | 1 | 2 = 1;
  private attenuator: 0 | 1 | 2 | 3 = 0;
  private agc: 0 | 1 | 2 | 3 | 4 = 4;
  private atuState: 0 | 1 | 2 | 3 = 1;
  private antennaPort: 1 | 2 | 3 = 1;
  private repeaterShift: RepeaterShift = 'simplex';
  private repeaterOffsetsKHz: Record<'10m' | '6m' | '2m' | '70cm', number> = {
    '10m': 100,
    '6m': 500,
    '2m': 600,
    '70cm': 5000,
  };
  private toneMode: ToneMode = 'off';
  private ctcssIndex = 8; // 88.5 Hz
  private dcsIndex = 0; // 023
  private vfoMemoryMode: 'vfo' | 'memory' = 'vfo';
  private memoryChannel = 1;
  private memories = new Map<number, MemoryChannel>();
  private savedVfoA = 14_250_000;
  private savedModeA: RadioModeCode = '2';
  private afGain = 148;
  private rfGain = 255;
  private squelch = 0;
  private micGain = 45;
  private tuneTimer: ReturnType<typeof setTimeout> | null = null;
  private sMeterPhase = 0;
  private lastSMeterRaw = 62;

  constructor(profile: RadioProfile) {
    super();
    this.profile = profile;
    if (profile.model === 'FTX-1') {
      this.vfoA = 146_940_000;
      this.vfoB = 14_250_000;
      this.modeA = '4'; // FM
      this.modeB = '2'; // USB
      this.repeaterShift = 'minus';
      this.toneMode = 'enc';
      this.ctcssIndex = 8; // 88.5 Hz
      this.powerWatts = profile.ftx1HeadType === 'field' ? 10 : 50;
    } else if (profile.model === 'FTDX-3000') {
      this.vfoA = 14_250_000;
      this.vfoB = 14_255_000;
      this.modeA = '2'; // USB
      this.modeB = '2'; // USB
      this.powerWatts = 100;
    } else {
      this.vfoA = 7_074_000;
      this.vfoB = 7_185_000;
      this.modeA = 'C'; // DATA-U
      this.modeB = '1'; // LSB
      this.powerWatts = 50;
    }
    this.savedVfoA = this.vfoA;
    this.savedModeA = this.modeA;
    this.seedDefaultMemories();
  }

  private seedDefaultMemories(): void {
    const isFtx1 = this.profile.model === 'FTX-1';
    const presets: MemoryChannel[] = isFtx1
      ? [
          { channel: 1, frequencyHz: 146_520_000, mode: '4', shift: 'simplex', toneMode: 'off', tag: '2M CALLING' },
          { channel: 2, frequencyHz: 146_940_000, mode: '4', shift: 'minus', toneMode: 'enc', tag: 'LOCAL 2M RPT' },
          { channel: 3, frequencyHz: 147_060_000, mode: '4', shift: 'plus', toneMode: 'tsq', tag: 'ARES 2M TSQ' },
          { channel: 4, frequencyHz: 444_500_000, mode: '4', shift: 'plus', toneMode: 'dcs', tag: '70CM DCS RPT' },
          { channel: 5, frequencyHz: 446_000_000, mode: '4', shift: 'simplex', toneMode: 'off', tag: '70CM CALL' },
          { channel: 6, frequencyHz: 52_525_000, mode: '4', shift: 'simplex', toneMode: 'off', tag: '6M FM CALL' },
          { channel: 7, frequencyHz: 53_050_000, mode: '4', shift: 'minus', toneMode: 'enc', tag: '6M REPEATER' },
          { channel: 8, frequencyHz: 29_620_000, mode: '4', shift: 'minus', toneMode: 'enc', tag: '10M FM RPT' },
          { channel: 9, frequencyHz: 14_250_000, mode: '2', shift: 'simplex', toneMode: 'off', tag: '20M SSB CALL' },
          { channel: 10, frequencyHz: 7_074_000, mode: 'C', shift: 'simplex', toneMode: 'off', tag: '40M FT8' },
        ]
      : [
          { channel: 1, frequencyHz: 29_600_000, mode: '4', shift: 'simplex', toneMode: 'off', tag: '10M FM CALL' },
          { channel: 2, frequencyHz: 29_620_000, mode: '4', shift: 'minus', toneMode: 'enc', tag: '10M FM RPT' },
          { channel: 3, frequencyHz: 52_525_000, mode: '4', shift: 'simplex', toneMode: 'off', tag: '6M FM CALL' },
          { channel: 4, frequencyHz: 53_050_000, mode: '4', shift: 'minus', toneMode: 'tsq', tag: '6M REPEATER' },
          { channel: 5, frequencyHz: 14_250_000, mode: '2', shift: 'simplex', toneMode: 'off', tag: '20M SSB' },
          { channel: 6, frequencyHz: 7_074_000, mode: 'C', shift: 'simplex', toneMode: 'off', tag: '40M FT8' },
        ];
    for (const m of presets) {
      this.memories.set(m.channel, m);
    }
  }

  private freqWidth(): number {
    return this.profile.model === 'FTDX-3000' ? 8 : 9;
  }

  private formatMemoryRead(ch: number): string | null {
    const m = this.memories.get(ch);
    if (!m) return null;
    const isFtx1 = this.profile.model === 'FTX-1';
    const chStr = isFtx1 ? padNumber(m.channel, 5) : padNumber(m.channel, 3);
    const freqStr = padNumber(m.frequencyHz, this.freqWidth());
    const toneCode =
      m.toneMode === 'tsq' ? '1' : m.toneMode === 'enc' ? '2' : m.toneMode === 'dcs' ? '3' : '0';
    const shiftCode = m.shift === 'plus' ? '1' : m.shift === 'minus' ? '2' : '0';
    return `MR${chStr}${freqStr}+000000${m.mode}1${toneCode}00${shiftCode};`;
  }

  private applyMemoryChannel(ch: number, respond: (frame: string) => void): void {
    const m = this.memories.get(ch);
    this.memoryChannel = ch;
    this.vfoMemoryMode = 'memory';
    if (m) {
      this.vfoA = m.frequencyHz;
      this.modeA = m.mode;
      this.repeaterShift = m.shift;
      this.toneMode = m.toneMode;
    }
    const isFtx1 = this.profile.model === 'FTX-1';
    respond(isFtx1 ? `MC0${padNumber(ch, 5)};` : `MC${padNumber(ch, 3)};`);
    if (isFtx1) respond('VM011;');
    respond(`FA${padNumber(this.vfoA, this.freqWidth())};`);
    respond(`MD0${this.modeA};`);
    const shiftCode = this.repeaterShift === 'plus' ? '1' : this.repeaterShift === 'minus' ? '2' : '0';
    respond(`OS0${shiftCode};`);
    const ctCode = isFtx1
      ? this.toneMode === 'enc'
        ? '1'
        : this.toneMode === 'tsq'
          ? '2'
          : this.toneMode === 'dcs'
            ? '3'
            : '0'
      : this.toneMode === 'tsq'
        ? '1'
        : this.toneMode === 'enc'
          ? '2'
          : '0';
    respond(`CT0${ctCode};`);
  }

  public updateProfile(profile: RadioProfile): void {
    this.profile = profile;
    if (profile.model === 'FTX-1' && profile.ftx1HeadType === 'field' && this.powerWatts > 10) {
      this.powerWatts = 10;
    }
  }

  public close(): void {
    if (this.tuneTimer) {
      clearTimeout(this.tuneTimer);
      this.tuneTimer = null;
    }
  }

  public write(rawFrame: string): void {
    const trimmed = rawFrame.trim();
    if (!trimmed.endsWith(';')) return;
    const body = trimmed.slice(0, -1);
    const cmd = body.slice(0, 2).toUpperCase();
    const args = body.slice(2);

    const respond = (frame: string) => {
      queueMicrotask(() => this.emit('frame', frame));
    };

    if (cmd === 'PS') {
      if (args === '') {
        respond(`PS${this.powerOn ? '1' : '0'};`);
      } else if (args === '0') {
        if (this.tuneTimer) {
          clearTimeout(this.tuneTimer);
          this.tuneTimer = null;
        }
        this.powerOn = false;
        this.txActive = false;
        this.moxActive = false;
        if (this.atuState === 2 || this.atuState === 3) this.atuState = 1;
        respond('PS0;');
      } else if (args === '1') {
        this.powerOn = true;
        respond('PS1;');
      }
      return;
    }

    if (!this.powerOn) {
      return;
    }

    switch (cmd) {
      case 'ID':
        respond(
          this.profile.model === 'FTX-1'
            ? 'ID0840;'
            : this.profile.model === 'FTDX-3000'
              ? 'ID0462;'
              : 'ID0800;'
        );
        break;
      case 'VE':
        respond(
          this.profile.model === 'FTX-1'
            ? 'VE00112;'
            : this.profile.model === 'FTDX-3000'
              ? 'VE00125;'
              : 'VE00109;'
        );
        break;
      case 'AI':
        if (args === '') {
          respond(`AI${this.aiEnabled ? '1' : '0'};`);
        } else if (args === '0' || args === '1') {
          this.aiEnabled = args === '1';
          respond(`AI${this.aiEnabled ? '1' : '0'};`);
        }
        break;
      case 'FA':
        if (args === '') {
          respond(`FA${padNumber(this.vfoA, this.freqWidth())};`);
        } else {
          const hz = parseInt(args, 10);
          if (!Number.isNaN(hz)) {
            this.vfoA = hz;
            if (this.aiEnabled) respond(`FA${padNumber(this.vfoA, this.freqWidth())};`);
          }
        }
        break;
      case 'FB':
        if (args === '') {
          respond(`FB${padNumber(this.vfoB, this.freqWidth())};`);
        } else {
          const hz = parseInt(args, 10);
          if (!Number.isNaN(hz)) {
            this.vfoB = hz;
            if (this.aiEnabled) respond(`FB${padNumber(this.vfoB, this.freqWidth())};`);
          }
        }
        break;
      case 'AB':
        this.vfoB = this.vfoA;
        this.modeB = this.modeA;
        respond(`FB${padNumber(this.vfoB, this.freqWidth())};`);
        respond(`MD1${this.modeB};`);
        break;
      case 'BA':
        this.vfoA = this.vfoB;
        this.modeA = this.modeB;
        respond(`FA${padNumber(this.vfoA, this.freqWidth())};`);
        respond(`MD0${this.modeA};`);
        break;
      case 'SV': {
        const tmpF = this.vfoA;
        const tmpM = this.modeA;
        this.vfoA = this.vfoB;
        this.modeA = this.modeB;
        this.vfoB = tmpF;
        this.modeB = tmpM;
        respond(`FA${padNumber(this.vfoA, this.freqWidth())};`);
        respond(`FB${padNumber(this.vfoB, this.freqWidth())};`);
        respond(`MD0${this.modeA};`);
        respond(`MD1${this.modeB};`);
        break;
      }
      case 'BS': {
        const vfo = args.length >= 3 ? args[0] : '0';
        const code = args.length >= 3 ? args.slice(1, 3) : args.slice(0, 2);
        const band = BAND_SELECT_MAP.find((b) => b.code === code);
        if (band) {
          if (vfo === '0') {
            this.vfoA = band.defaultHz;
            respond(`FA${padNumber(this.vfoA, this.freqWidth())};`);
          } else {
            this.vfoB = band.defaultHz;
            respond(`FB${padNumber(this.vfoB, this.freqWidth())};`);
          }
        }
        break;
      }
      case 'MD':
        if (args.length === 1) {
          respond(`MD${args}${args === '0' ? this.modeA : this.modeB};`);
        } else if (args.length >= 2) {
          const m = args[1].toUpperCase() as RadioModeCode;
          if (args[0] === '0') this.modeA = m;
          else this.modeB = m;
          if (this.aiEnabled) respond(`MD${args[0]}${m};`);
        }
        break;
      case 'PC': {
        const isFtx1 = this.profile.model === 'FTX-1';
        const headDigit = this.profile.ftx1HeadType === 'field' ? '1' : '2';
        if (args === '') {
          respond(isFtx1 ? `PC${headDigit}${padNumber(this.powerWatts, 3)};` : `PC${padNumber(this.powerWatts, 3)};`);
        } else if (isFtx1 && args.length === 4) {
          this.powerWatts = Math.max(5, Math.min(headDigit === '1' ? 10 : 100, parseInt(args.slice(1, 4), 10) || 10));
          if (this.aiEnabled) respond(`PC${headDigit}${padNumber(this.powerWatts, 3)};`);
        } else if (args.length === 3) {
          this.powerWatts = Math.max(5, Math.min(100, parseInt(args, 10) || 50));
          if (this.aiEnabled) respond(`PC${padNumber(this.powerWatts, 3)};`);
        }
        break;
      }
      case 'ST':
        if (args === '') respond(`ST${this.split ? '1' : '0'};`);
        else {
          this.split = args === '1';
          this.txOnSub = this.split;
          if (this.aiEnabled) respond(`ST${this.split ? '1' : '0'};`);
        }
        break;
      case 'FT':
        if (args === '') respond(`FT${this.txOnSub ? '1' : '0'};`);
        else {
          this.txOnSub = args === '1' || args === '3';
          if (this.profile.model === 'FTDX-3000') {
            this.split = this.txOnSub;
          }
          if (this.aiEnabled) respond(`FT${this.txOnSub ? '1' : '0'};`);
        }
        break;
      case 'TX':
        if (args === '') respond(`TX${this.txActive ? '1' : '0'};`);
        else {
          this.txActive = args !== '0';
          if (!this.txActive) this.moxActive = false;
          respond(`TX${this.txActive ? '1' : '0'};`);
        }
        break;
      case 'MX':
        if (args === '') respond(`MX${this.moxActive ? '1' : '0'};`);
        else {
          this.moxActive = args === '1';
          this.txActive = this.moxActive;
          respond(`MX${this.moxActive ? '1' : '0'};`);
          respond(`TX${this.txActive ? '1' : '0'};`);
        }
        break;
      case 'AC': {
        const prefix =
          args.length >= 2 && (args[0] === '0' || args[0] === '1') && (args[1] === '0' || args[1] === '2')
            ? args.slice(0, 2)
            : this.profile.model === 'FTX-1' && this.profile.ftx1HeadType === 'field'
              ? '10'
              : '00';
        if (args === '') {
          respond(`AC${prefix}${this.atuState};`);
        } else if (args.length >= 3) {
          const p3 = parseInt(args[2], 10);
          if (p3 === 0 || p3 === 1) {
            if (this.tuneTimer) clearTimeout(this.tuneTimer);
            this.atuState = p3;
            this.txActive = false;
            respond(`AC${prefix}${this.atuState};`);
          } else if (p3 === 2 || p3 === 3) {
            this.atuState = 3;
            this.txActive = true;
            respond(`AC${prefix}${this.atuState};`);
            respond('TX1;');
            if (this.tuneTimer) clearTimeout(this.tuneTimer);
            this.tuneTimer = setTimeout(() => {
              this.atuState = 1;
              this.txActive = false;
              respond(`AC${prefix}1;`);
              respond('TX0;');
            }, 1800);
          }
        }
        break;
      }
      case 'RI': {
        const tx = this.txActive ? '1' : '0';
        const tuning = this.atuState === 3 || this.atuState === 2 ? '1' : '0';
        const sqlOpen = this.isVirtualSquelchOpen() ? '1' : '0';
        respond(`RI000${tx}0${tuning}0${sqlOpen};`);
        break;
      }
      case 'AN': {
        if (args === '0' || args === '') {
          respond(`AN0${this.antennaPort};`);
        } else if (args.length >= 2 && args[0] === '0') {
          const p = parseInt(args[1], 10);
          if (p === 1 || p === 2 || p === 3) {
            this.antennaPort = p;
            if (this.aiEnabled) respond(`AN0${this.antennaPort};`);
          }
        }
        break;
      }
      case 'EX': {
        if (args === '030704') {
          respond(`EX030704${this.antennaPort === 2 ? '1' : '0'};`);
        } else if (args.startsWith('030704') && args.length >= 7) {
          const val = args[6];
          if (val === '0' || val === '1') {
            this.antennaPort = val === '1' ? 2 : 1;
            if (this.aiEnabled) {
              respond(`EX030704${val};`);
            }
          }
        } else if (args.startsWith('085') || args.startsWith('086')) {
          const code = args.slice(0, 3);
          const band = code === '085' ? '10m' : '6m';
          if (args.length === 3) {
            respond(`EX${code}${padNumber(this.repeaterOffsetsKHz[band], 4)};`);
          } else if (args.length >= 7) {
            const raw = parseInt(args.slice(3, 7), 10);
            if (!Number.isNaN(raw)) {
              this.repeaterOffsetsKHz[band] = raw;
              if (this.aiEnabled) respond(`EX${code}${padNumber(raw, 4)};`);
            }
          }
        } else if (args.length >= 6) {
          const code = args.slice(0, 6);
          const bandMap: Record<string, '10m' | '6m' | '2m' | '70cm'> = {
            '010316': '10m',
            '010317': '6m',
            '010318': '2m',
            '010319': '70cm',
            '010310': '10m',
            '010311': '6m',
          };
          const band = bandMap[code];
          if (band) {
            const is10kUnit = code === '010318' || code === '010319';
            if (args.length === 6) {
              const encoded = is10kUnit
                ? Math.round(this.repeaterOffsetsKHz[band] / 10)
                : this.repeaterOffsetsKHz[band];
              respond(`EX${code}${padNumber(encoded, 4)};`);
            } else if (args.length >= 10) {
              const raw = parseInt(args.slice(6, 10), 10);
              if (!Number.isNaN(raw)) {
                this.repeaterOffsetsKHz[band] = is10kUnit ? raw * 10 : raw;
                if (this.aiEnabled) {
                  respond(`EX${code}${padNumber(raw, 4)};`);
                }
              }
            }
          }
        }
        break;
      }
      case 'OS': {
        const shiftCode =
          this.repeaterShift === 'plus' ? '1' : this.repeaterShift === 'minus' ? '2' : '0';
        if (args.length === 1) {
          respond(`OS0${shiftCode};`);
        } else if (args.length >= 2 && args[0] === '0') {
          const p2 = args[1];
          if (p2 === '0') this.repeaterShift = 'simplex';
          else if (p2 === '1') this.repeaterShift = 'plus';
          else if (p2 === '2') this.repeaterShift = 'minus';
          const out =
            this.repeaterShift === 'plus' ? '1' : this.repeaterShift === 'minus' ? '2' : '0';
          if (this.aiEnabled) respond(`OS0${out};`);
        }
        break;
      }
      case 'CT': {
        const isFtx1 = this.profile.model === 'FTX-1';
        const encodeCt = () =>
          isFtx1
            ? this.toneMode === 'enc'
              ? '1'
              : this.toneMode === 'tsq'
                ? '2'
                : this.toneMode === 'dcs'
                  ? '3'
                  : '0'
            : this.toneMode === 'tsq'
              ? '1'
              : this.toneMode === 'enc'
                ? '2'
                : '0';
        if (args.length === 1) {
          respond(`CT0${encodeCt()};`);
        } else if (args.length >= 2 && args[0] === '0') {
          const p2 = args[1];
          if (isFtx1) {
            if (p2 === '0') this.toneMode = 'off';
            else if (p2 === '1') this.toneMode = 'enc';
            else if (p2 === '2') this.toneMode = 'tsq';
            else if (p2 === '3') this.toneMode = 'dcs';
          } else {
            if (p2 === '0') this.toneMode = 'off';
            else if (p2 === '1') this.toneMode = 'tsq';
            else if (p2 === '2') this.toneMode = 'enc';
          }
          if (this.aiEnabled) respond(`CT0${encodeCt()};`);
        }
        break;
      }
      case 'CN': {
        if (args.length === 2 && args[0] === '0') {
          if (args[1] === '0') respond(`CN00${padNumber(this.ctcssIndex, 3)};`);
          else if (args[1] === '1') respond(`CN01${padNumber(this.dcsIndex, 3)};`);
        } else if (args.length >= 5 && args[0] === '0') {
          const idx = parseInt(args.slice(2, 5), 10);
          if (!Number.isNaN(idx)) {
            if (args[1] === '0' && idx >= 0 && idx <= 49) {
              this.ctcssIndex = idx;
              if (this.aiEnabled) respond(`CN00${padNumber(this.ctcssIndex, 3)};`);
            } else if (args[1] === '1' && idx >= 0 && idx <= 103) {
              this.dcsIndex = idx;
              if (this.aiEnabled) respond(`CN01${padNumber(this.dcsIndex, 3)};`);
            }
          }
        }
        break;
      }
      case 'VM': {
        const isFtx1 = this.profile.model === 'FTX-1';
        if (args === '') {
          // Toggle VFO <-> Memory (FT-710)
          if (this.vfoMemoryMode === 'vfo') {
            this.savedVfoA = this.vfoA;
            this.savedModeA = this.modeA;
            this.applyMemoryChannel(this.memoryChannel, respond);
          } else {
            this.vfoMemoryMode = 'vfo';
            this.vfoA = this.savedVfoA;
            this.modeA = this.savedModeA;
            respond(isFtx1 ? 'VM000;' : 'MC000;');
            respond(`FA${padNumber(this.vfoA, 9)};`);
            respond(`MD0${this.modeA};`);
          }
        } else if (args.length === 1) {
          respond(`VM0${this.vfoMemoryMode === 'memory' ? '11' : '00'};`);
        } else if (args.length >= 3 && args[0] === '0') {
          const p2 = args.slice(1, 3);
          if (p2 === '00') {
            if (this.vfoMemoryMode === 'memory') {
              this.vfoA = this.savedVfoA;
              this.modeA = this.savedModeA;
            }
            this.vfoMemoryMode = 'vfo';
            respond('VM000;');
            respond(`FA${padNumber(this.vfoA, 9)};`);
            respond(`MD0${this.modeA};`);
          } else {
            if (this.vfoMemoryMode === 'vfo') {
              this.savedVfoA = this.vfoA;
              this.savedModeA = this.modeA;
            }
            this.applyMemoryChannel(this.memoryChannel, respond);
          }
        }
        break;
      }
      case 'MC': {
        const isFtx1 = this.profile.model === 'FTX-1';
        if (args === '') {
          if (isFtx1) {
            respond(`MC0${padNumber(this.memoryChannel, 5)};`);
          } else {
            respond(this.vfoMemoryMode === 'memory' ? `MC${padNumber(this.memoryChannel, 3)};` : 'MC000;');
          }
        } else {
          const ch = isFtx1 && args.length >= 6 ? parseInt(args.slice(1, 6), 10) : parseInt(args, 10);
          if (!Number.isNaN(ch) && ch >= 1 && ch <= 99) {
            if (this.vfoMemoryMode === 'vfo') {
              this.savedVfoA = this.vfoA;
              this.savedModeA = this.modeA;
            }
            this.applyMemoryChannel(ch, respond);
          }
        }
        break;
      }
      case 'CH': {
        const programmed = Array.from(this.memories.keys()).sort((a, b) => a - b);
        if (programmed.length > 0) {
          const idx = programmed.indexOf(this.memoryChannel);
          const dir = args === '1' ? -1 : 1;
          const nextIdx =
            idx === -1
              ? 0
              : (idx + dir + programmed.length) % programmed.length;
          this.applyMemoryChannel(programmed[nextIdx], respond);
        }
        break;
      }
      case 'MR': {
        const ch = parseInt(args, 10);
        if (!Number.isNaN(ch) && ch >= 1 && ch <= 99) {
          const formatted = this.formatMemoryRead(ch);
          respond(formatted ?? '?;');
        } else {
          respond('?;');
        }
        break;
      }
      case 'MT': {
        const isFtx1 = this.profile.model === 'FTX-1';
        const chLen = isFtx1 ? 5 : 3;
        const ch = parseInt(args.slice(0, chLen), 10);
        if (Number.isNaN(ch) || ch < 1 || ch > 99) {
          respond('?;');
          break;
        }
        if (args.length <= chLen) {
          const mem = this.memories.get(ch);
          if (!mem) {
            respond('?;');
          } else {
            const paddedTag = mem.tag.slice(0, 12).padEnd(12, ' ');
            respond(`MT${padNumber(ch, chLen)}${paddedTag};`);
          }
        } else {
          const tag = args.slice(chLen, chLen + 12).trim();
          const mem = this.memories.get(ch);
          if (mem) {
            mem.tag = tag;
            const paddedTag = mem.tag.slice(0, 12).padEnd(12, ' ');
            respond(`MT${padNumber(ch, chLen)}${paddedTag};`);
          }
        }
        break;
      }
      case 'MW': {
        const isFtx1 = this.profile.model === 'FTX-1';
        const chLen = isFtx1 && args.length >= 27 ? 5 : 3;
        const fLen = this.profile.model === 'FTDX-3000' || args.length === 24 ? 8 : 9;
        if (args.length >= chLen + fLen + 13) {
          const ch = parseInt(args.slice(0, chLen), 10);
          const freqHz = parseInt(args.slice(chLen, chLen + fLen), 10);
          const tail = chLen + fLen;
          const modeChar = args[tail + 7]?.toUpperCase() as RadioModeCode;
          const toneChar = args[tail + 9];
          const shiftChar = args[tail + 12];
          if (!Number.isNaN(ch) && ch >= 1 && ch <= 99 && !Number.isNaN(freqHz) && freqHz > 0) {
            const existing = this.memories.get(ch);
            const toneMode: ToneMode =
              toneChar === '1' ? 'tsq' : toneChar === '2' ? 'enc' : toneChar === '3' ? 'dcs' : 'off';
            const shift: RepeaterShift =
              shiftChar === '1' ? 'plus' : shiftChar === '2' ? 'minus' : 'simplex';
            this.memories.set(ch, {
              channel: ch,
              frequencyHz: freqHz,
              mode: modeChar || '4',
              shift,
              toneMode,
              tag: existing?.tag || `CH ${padNumber(ch, 2)}`,
            });
          }
        }
        break;
      }
      case 'SH': {
        const is3000 = this.profile.model === 'FTDX-3000';
        if (args.length === 1) {
          respond(is3000 ? `SH${args}${padNumber(this.filterCode, 2)};` : `SH${args}0${padNumber(this.filterCode, 2)};`);
        } else if (args.length >= 3) {
          const codeStr = args.length >= 4 ? args.slice(2, 4) : args.slice(1, 3);
          this.filterCode = parseInt(codeStr, 10) || 13;
          if (this.aiEnabled) {
            respond(is3000 ? `SH0${padNumber(this.filterCode, 2)};` : `SH00${padNumber(this.filterCode, 2)};`);
          }
        }
        break;
      }
      case 'NA':
        if (args.length === 1) respond(`NA0${this.narrow ? '1' : '0'};`);
        else if (args.length >= 2) {
          this.narrow = args[1] === '1';
          if (this.aiEnabled) respond(`NA0${this.narrow ? '1' : '0'};`);
        }
        break;
      case 'IS': {
        const is3000 = this.profile.model === 'FTDX-3000';
        if (args.length === 1) {
          const sign = this.ifShift < 0 ? '-' : '+';
          respond(
            is3000
              ? `IS0${sign}${padNumber(Math.abs(this.ifShift), 4)};`
              : `IS00${sign}${padNumber(Math.abs(this.ifShift), 4)};`
          );
        } else if (args.length >= 6) {
          const signIdx = args.length >= 7 ? 2 : 1;
          const sign = args[signIdx] === '-' ? -1 : 1;
          this.ifShift = sign * (parseInt(args.slice(signIdx + 1, signIdx + 5), 10) || 0);
          if (this.aiEnabled) {
            const s = this.ifShift < 0 ? '-' : '+';
            respond(
              is3000
                ? `IS0${s}${padNumber(Math.abs(this.ifShift), 4)};`
                : `IS00${s}${padNumber(Math.abs(this.ifShift), 4)};`
            );
          }
        }
        break;
      }
      case 'BC':
        if (args.length === 1) respond(`BC0${this.autoNotch ? '1' : '0'};`);
        else if (args.length >= 2) {
          this.autoNotch = args[1] === '1';
          if (this.aiEnabled) respond(`BC0${this.autoNotch ? '1' : '0'};`);
        }
        break;
      case 'BP':
        if (args.length === 2) {
          if (args[1] === '0') respond(`BP00${this.manualNotch ? '001' : '000'};`);
          else respond(`BP01${padNumber(this.manualNotchFreq10, 3)};`);
        } else if (args.length >= 5) {
          if (args[1] === '0') {
            this.manualNotch = args.slice(2, 5) === '001';
            if (this.aiEnabled) respond(`BP00${this.manualNotch ? '001' : '000'};`);
          } else {
            this.manualNotchFreq10 = Math.max(1, Math.min(320, parseInt(args.slice(2, 5), 10) || 100));
            if (this.aiEnabled) respond(`BP01${padNumber(this.manualNotchFreq10, 3)};`);
          }
        }
        break;
      case 'NR':
        if (args.length === 1) respond(`NR0${this.dnrLevel > 0 ? '1' : '0'};`);
        else if (args.length >= 2) {
          if (args[1] === '0') this.dnrLevel = 0;
          else if (this.dnrLevel === 0) this.dnrLevel = 3;
          if (this.aiEnabled) respond(`NR0${this.dnrLevel > 0 ? '1' : '0'};`);
        }
        break;
      case 'RL':
        if (args.length === 1) respond(`RL0${padNumber(this.dnrLevel, 2)};`);
        else if (args.length >= 3) {
          this.dnrLevel = parseInt(args.slice(1, 3), 10) || 0;
          if (this.aiEnabled) respond(`RL0${padNumber(this.dnrLevel, 2)};`);
        }
        break;
      case 'NL':
        if (args.length === 1) respond(`NL0${padNumber(this.nbLevel, 3)};`);
        else if (args.length >= 4) {
          this.nbLevel = parseInt(args.slice(1, 4), 10) || 0;
          if (this.aiEnabled) respond(`NL0${padNumber(this.nbLevel, 3)};`);
        }
        break;
      case 'PA':
        if (args.length === 1) respond(`PA0${this.preamp};`);
        else if (args.length >= 2) {
          const v = parseInt(args[1], 10);
          if (v === 0 || v === 1 || v === 2) this.preamp = v;
          if (this.aiEnabled) respond(`PA0${this.preamp};`);
        }
        break;
      case 'RA':
        if (args.length === 1) respond(`RA0${this.attenuator};`);
        else if (args.length >= 2) {
          const v = parseInt(args[1], 10);
          if (v >= 0 && v <= 3) this.attenuator = v as 0 | 1 | 2 | 3;
          if (this.aiEnabled) respond(`RA0${this.attenuator};`);
        }
        break;
      case 'GT':
        if (args.length === 1) respond(`GT0${this.agc};`);
        else if (args.length >= 2) {
          const v = parseInt(args[1], 10);
          if (v >= 0 && v <= 4) this.agc = v as 0 | 1 | 2 | 3 | 4;
          if (this.aiEnabled) respond(`GT0${this.agc};`);
        }
        break;
      case 'AG':
        if (args.length === 1) respond(`AG0${padNumber(this.afGain, 3)};`);
        else if (args.length >= 4) {
          this.afGain = Math.max(0, Math.min(255, parseInt(args.slice(1, 4), 10) || 0));
          if (this.aiEnabled) respond(`AG0${padNumber(this.afGain, 3)};`);
        }
        break;
      case 'RG':
        if (args.length === 1) respond(`RG0${padNumber(this.rfGain, 3)};`);
        else if (args.length >= 4) {
          this.rfGain = Math.max(0, Math.min(255, parseInt(args.slice(1, 4), 10) || 0));
          if (this.aiEnabled) respond(`RG0${padNumber(this.rfGain, 3)};`);
        }
        break;
      case 'SQ': {
        const maxSq = this.profile.model === 'FTX-1' ? 255 : 100;
        if (args.length === 1) respond(`SQ0${padNumber(this.squelch, 3)};`);
        else if (args.length >= 4) {
          this.squelch = Math.max(0, Math.min(maxSq, parseInt(args.slice(1, 4), 10) || 0));
          if (this.aiEnabled) respond(`SQ0${padNumber(this.squelch, 3)};`);
        }
        break;
      }
      case 'MG':
        if (args === '') respond(`MG${padNumber(this.micGain, 3)};`);
        else {
          this.micGain = Math.max(0, Math.min(100, parseInt(args, 10) || 0));
          if (this.aiEnabled) respond(`MG${padNumber(this.micGain, 3)};`);
        }
        break;
      case 'BY': {
        if (this.profile.model === 'FTX-1') {
          respond('?;');
          break;
        }
        const hasSignal = this.isVirtualSquelchOpen();
        respond(`BY${hasSignal ? '1' : '0'}0;`);
        break;
      }
      case 'SM': {
        this.sMeterPhase += 0.35;
        if (this.txActive) {
          this.lastSMeterRaw = 0;
          respond('SM0000;');
          break;
        }
        // Realistic HF/VHF band noise floor + QSB fading + preamp/attenuator response
        const preampBoost = this.preamp * 18 - this.attenuator * 22;
        const dnrQuiet = this.dnrLevel * 2;
        const qsb = Math.sin(this.sMeterPhase) * 14 + Math.cos(this.sMeterPhase * 2.3) * 8;
        const signalBump = Math.abs((this.vfoA % 100_000) - 50_000) < 3_000 ? 48 : 0;
        const raw = Math.max(8, Math.min(248, Math.round(62 + preampBoost - dnrQuiet + qsb + signalBump)));
        this.lastSMeterRaw = raw;
        respond(`SM0${padNumber(raw, 3)};`);
        break;
      }
      case 'RM': {
        const p1 = args[0];
        if (p1 === '1') {
          this.write('SM0;');
        } else if (p1 === '4') {
          const alc = this.txActive ? Math.round(95 + Math.sin(Date.now() / 160) * 18) : 0;
          respond(`RM4${padNumber(alc, 3)}000;`);
        } else if (p1 === '5') {
          const maxW = this.profile.model === 'FTX-1' && this.profile.ftx1HeadType === 'field' ? 10 : 100;
          const poRaw = this.txActive
            ? Math.min(255, Math.round((this.powerWatts / maxW) * 255 * (0.94 + Math.sin(Date.now() / 120) * 0.05)))
            : 0;
          respond(`RM5${padNumber(poRaw, 3)}000;`);
        } else if (p1 === '6') {
          const swrRaw = this.txActive
            ? this.atuState === 1
              ? Math.round(28 + Math.sin(Date.now() / 220) * 6)
              : Math.round(96 + Math.sin(Date.now() / 220) * 12)
            : 0;
          respond(`RM6${padNumber(swrRaw, 3)}000;`);
        } else if (p1 === '8') {
          // 13.8V -> ~220
          respond('RM8220000;');
        }
        break;
      }
      default:
        break;
    }
  }

  private isVirtualSquelchOpen(): boolean {
    if (this.squelch === 0) return true;
    if (this.txActive) return false;
    const maxSq = this.profile.model === 'FTX-1' ? 255 : 100;
    const thresholdRaw = (this.squelch / maxSq) * 255;
    return this.lastSMeterRaw >= thresholdRaw;
  }
}
