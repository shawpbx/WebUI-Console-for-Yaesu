import { EventEmitter } from 'node:events';
import { BAND_SELECT_MAP, padNumber } from './catProtocol.ts';
import type { RadioModeCode, RadioProfile } from './types.ts';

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
  private antennaPort: 1 | 2 = 1;
  private afGain = 148;
  private rfGain = 255;
  private micGain = 45;
  private tuneTimer: ReturnType<typeof setTimeout> | null = null;
  private sMeterPhase = 0;

  constructor(profile: RadioProfile) {
    super();
    this.profile = profile;
    if (profile.model === 'FTX-1') {
      this.vfoA = 14_250_000;
      this.vfoB = 144_200_000;
      this.modeA = '2'; // USB
      this.modeB = 'H'; // C4FM-DN
      this.powerWatts = profile.ftx1HeadType === 'field' ? 10 : 50;
    } else {
      this.vfoA = 7_074_000;
      this.vfoB = 7_185_000;
      this.modeA = 'C'; // DATA-U
      this.modeB = '1'; // LSB
      this.powerWatts = 50;
    }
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
        respond(this.profile.model === 'FTX-1' ? 'ID0840;' : 'ID0800;');
        break;
      case 'VE':
        respond(this.profile.model === 'FTX-1' ? 'VE00112;' : 'VE00109;');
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
          respond(`FA${padNumber(this.vfoA, 9)};`);
        } else {
          const hz = parseInt(args, 10);
          if (!Number.isNaN(hz)) {
            this.vfoA = hz;
            if (this.aiEnabled) respond(`FA${padNumber(this.vfoA, 9)};`);
          }
        }
        break;
      case 'FB':
        if (args === '') {
          respond(`FB${padNumber(this.vfoB, 9)};`);
        } else {
          const hz = parseInt(args, 10);
          if (!Number.isNaN(hz)) {
            this.vfoB = hz;
            if (this.aiEnabled) respond(`FB${padNumber(this.vfoB, 9)};`);
          }
        }
        break;
      case 'AB':
        this.vfoB = this.vfoA;
        this.modeB = this.modeA;
        respond(`FB${padNumber(this.vfoB, 9)};`);
        respond(`MD1${this.modeB};`);
        break;
      case 'BA':
        this.vfoA = this.vfoB;
        this.modeA = this.modeB;
        respond(`FA${padNumber(this.vfoA, 9)};`);
        respond(`MD0${this.modeA};`);
        break;
      case 'SV': {
        const tmpF = this.vfoA;
        const tmpM = this.modeA;
        this.vfoA = this.vfoB;
        this.modeA = this.modeB;
        this.vfoB = tmpF;
        this.modeB = tmpM;
        respond(`FA${padNumber(this.vfoA, 9)};`);
        respond(`FB${padNumber(this.vfoB, 9)};`);
        respond(`MD0${this.modeA};`);
        respond(`MD1${this.modeB};`);
        break;
      }
      case 'BS': {
        if (args.length >= 3) {
          const vfo = args[0];
          const code = args.slice(1, 3);
          const band = BAND_SELECT_MAP.find((b) => b.code === code);
          if (band) {
            if (vfo === '0') {
              this.vfoA = band.defaultHz;
              respond(`FA${padNumber(this.vfoA, 9)};`);
            } else {
              this.vfoB = band.defaultHz;
              respond(`FB${padNumber(this.vfoB, 9)};`);
            }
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
          this.txOnSub = args === '1';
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
        respond(`RI000${tx}0${tuning}00;`);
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
        }
        break;
      }
      case 'SH':
        if (args.length === 1) {
          respond(`SH${args}0${padNumber(this.filterCode, 2)};`);
        } else if (args.length >= 4) {
          this.filterCode = parseInt(args.slice(2, 4), 10) || 13;
          if (this.aiEnabled) respond(`SH00${padNumber(this.filterCode, 2)};`);
        }
        break;
      case 'NA':
        if (args.length === 1) respond(`NA0${this.narrow ? '1' : '0'};`);
        else if (args.length >= 2) {
          this.narrow = args[1] === '1';
          if (this.aiEnabled) respond(`NA0${this.narrow ? '1' : '0'};`);
        }
        break;
      case 'IS':
        if (args.length === 1) {
          const sign = this.ifShift < 0 ? '-' : '+';
          respond(`IS00${sign}${padNumber(Math.abs(this.ifShift), 4)};`);
        } else if (args.length >= 7) {
          const sign = args[2] === '-' ? -1 : 1;
          this.ifShift = sign * (parseInt(args.slice(3, 7), 10) || 0);
          if (this.aiEnabled) {
            const s = this.ifShift < 0 ? '-' : '+';
            respond(`IS00${s}${padNumber(Math.abs(this.ifShift), 4)};`);
          }
        }
        break;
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
      case 'MG':
        if (args === '') respond(`MG${padNumber(this.micGain, 3)};`);
        else {
          this.micGain = Math.max(0, Math.min(100, parseInt(args, 10) || 0));
          if (this.aiEnabled) respond(`MG${padNumber(this.micGain, 3)};`);
        }
        break;
      case 'SM': {
        this.sMeterPhase += 0.35;
        if (this.txActive) {
          respond('SM0000;');
          break;
        }
        // Realistic HF/VHF band noise floor + QSB fading + preamp/attenuator response
        const preampBoost = this.preamp * 18 - this.attenuator * 22;
        const dnrQuiet = this.dnrLevel * 2;
        const qsb = Math.sin(this.sMeterPhase) * 14 + Math.cos(this.sMeterPhase * 2.3) * 8;
        const signalBump = Math.abs((this.vfoA % 100_000) - 50_000) < 3_000 ? 48 : 0;
        const raw = Math.max(8, Math.min(248, Math.round(62 + preampBoost - dnrQuiet + qsb + signalBump)));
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
}
