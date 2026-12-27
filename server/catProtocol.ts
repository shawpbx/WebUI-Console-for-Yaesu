import type { RadioModeCode, RadioModel, RadioState } from './types.ts';

export const MODE_LABELS: Record<RadioModeCode, string> = {
  '1': 'LSB',
  '2': 'USB',
  '3': 'CW-U',
  '4': 'FM',
  '5': 'AM',
  '6': 'RTTY-L',
  '7': 'CW-L',
  '8': 'DATA-L',
  '9': 'RTTY-U',
  A: 'DATA-FM',
  B: 'FM-N',
  C: 'DATA-U',
  D: 'AM-N',
  E: 'PSK',
  F: 'DATA-FM-N',
  H: 'C4FM-DN',
  I: 'C4FM-VW',
};

// Table 5 (Bandwidth Chart) from FTX-1 CAT Operation Reference Manual (2507-B) p.24 & FT-710 CAT Manual
export const SSB_WIDTH_TABLE: Record<number, string> = {
  0: 'Default',
  1: '300 Hz',
  2: '400 Hz',
  3: '600 Hz',
  4: '850 Hz',
  5: '1100 Hz',
  6: '1200 Hz',
  7: '1500 Hz',
  8: '1650 Hz',
  9: '1800 Hz',
  10: '1950 Hz',
  11: '2100 Hz',
  12: '2250 Hz',
  13: '2400 Hz',
  14: '2450 Hz',
  15: '2500 Hz',
  16: '2600 Hz',
  17: '2700 Hz',
  18: '2800 Hz',
  19: '2900 Hz',
  20: '3000 Hz',
  21: '3200 Hz',
  22: '3500 Hz',
  23: '4000 Hz',
};

export const CW_DATA_WIDTH_TABLE: Record<number, string> = {
  0: 'Default',
  1: '50 Hz',
  2: '100 Hz',
  3: '150 Hz',
  4: '200 Hz',
  5: '250 Hz',
  6: '300 Hz',
  7: '350 Hz',
  8: '400 Hz',
  9: '450 Hz',
  10: '500 Hz',
  11: '600 Hz',
  12: '800 Hz',
  13: '1200 Hz',
  14: '1400 Hz',
  15: '1700 Hz',
  16: '2000 Hz',
  17: '2400 Hz',
  18: '3000 Hz',
  19: '3200 Hz',
  20: '3500 Hz',
  21: '4000 Hz',
};

export function getFilterWidthLabel(mode: RadioModeCode, code: number): string {
  if (mode === '4' || mode === 'A' || mode === 'H' || mode === 'I') return '16 kHz';
  if (mode === '5' || mode === 'B' || mode === 'F') return '9.0 kHz';
  if (mode === 'D') return '6.0 kHz';
  if (mode === '1' || mode === '2') {
    return SSB_WIDTH_TABLE[code] ?? '2400 Hz';
  }
  return CW_DATA_WIDTH_TABLE[code] ?? '500 Hz';
}

export function padNumber(val: number, width: number): string {
  return String(Math.max(0, Math.round(val))).padStart(width, '0');
}

export function clampFrequency(hz: number, model: RadioModel): number {
  const min = 30_000;
  const max = model === 'FTX-1' ? 470_000_000 : 75_000_000;
  return Math.max(min, Math.min(max, Math.round(hz)));
}

export function buildSetFreqA(hz: number, model: RadioModel): string {
  return `FA${padNumber(clampFrequency(hz, model), 9)};`;
}

export function buildSetFreqB(hz: number, model: RadioModel): string {
  return `FB${padNumber(clampFrequency(hz, model), 9)};`;
}

export function buildSetMode(vfo: 0 | 1, mode: RadioModeCode): string {
  return `MD${vfo}${mode};`;
}

export function buildSetPower(
  watts: number,
  model: RadioModel,
  ftx1HeadType: 'field' | 'optima' = 'optima'
): string {
  if (model === 'FTX-1') {
    // FTX-1 CAT Manual p.21: PC P1 P2 P2 P2; (P1=1 field 005-010W, P1=2 SPA-1 005-100W)
    const p1 = ftx1HeadType === 'field' ? '1' : '2';
    const maxW = ftx1HeadType === 'field' ? 10 : 100;
    const clamped = Math.max(5, Math.min(maxW, Math.round(watts)));
    return `PC${p1}${padNumber(clamped, 3)};`;
  }
  // FT-710 CAT Manual: PC P1 P1 P1; (005-100W)
  const clamped = Math.max(5, Math.min(100, Math.round(watts)));
  return `PC${padNumber(clamped, 3)};`;
}

export function buildSetFilterWidth(code: number, vfo: 0 | 1 = 0): string {
  const clamped = Math.max(0, Math.min(23, Math.round(code)));
  return `SH${vfo}0${padNumber(clamped, 2)};`;
}

export function buildSetIfShift(hz: number, vfo: 0 | 1 = 0): string {
  const clamped = Math.max(-1200, Math.min(1200, Math.round(hz / 20) * 20));
  const sign = clamped < 0 ? '-' : '+';
  return `IS${vfo}0${sign}${padNumber(Math.abs(clamped), 4)};`;
}

export function buildSetDnr(level: number, model: RadioModel, vfo: 0 | 1 = 0): string[] {
  if (model === 'FTX-1') {
    // FTX-1 CAT Manual p.23: RL P1 P2 P2; (00=OFF, 01-10)
    const clamped = Math.max(0, Math.min(10, Math.round(level)));
    return [`RL${vfo}${padNumber(clamped, 2)};`];
  }
  // FT-710 uses NR00;/NR01; + RL001..RL015;
  const clamped = Math.max(0, Math.min(15, Math.round(level)));
  if (clamped === 0) {
    return [`NR${vfo}0;`];
  }
  return [`NR${vfo}1;`, `RL${vfo}${padNumber(clamped, 2)};`];
}

export function buildSetAtu(
  action: 'off' | 'on' | 'tune',
  _model: RadioModel,
  prefix = '00',
  tuneCode: '2' | '3' = '3'
): string {
  // Both Yaesu FTX-1 (CAT Manual 2507-B p.6) and FT-710 use AC P1 P2 P3;
  // P1: 0=Internal ATU (Optima/FT-710), 1=External ATU (FC-80/FC-40)
  // P2: 0=Antenna Tuner, 2=ATAS
  // P3: 0=OFF/Tuning Stop, 1=ON, 3=Tuning Start (2 fallback for legacy firmware)
  const p1 = prefix[0] === '1' ? '1' : '0';
  const p2 = prefix[1] === '2' ? '2' : '0';
  const p3 = action === 'off' ? '0' : action === 'on' ? '1' : tuneCode;
  return `AC${p1}${p2}${p3};`;
}

export function buildSetAntenna(port: 1 | 2): string {
  // FTX-1 CAT Manual (2507-B) p.9 & Table 3 p.13:
  // EX 03 (OPERATION SETTING) 07 (OPTION) 04 (HF ANT SELECT): 0 = ANT1, 1 = ANT2
  return port === 2 ? 'EX0307041;' : 'EX0307040;';
}

export function buildSetPowerSwitch(on: boolean): string {
  // Yaesu FTX-1 (CAT Manual 2507-B p.22) & FT-710: PS0; = Power OFF, PS1; = Power ON
  return on ? 'PS1;' : 'PS0;';
}

export function rawSMeterToDbm(raw: number): number {
  // Approximate Yaesu S-meter curve: 0 -> -127 dBm (S0), 130 -> -73 dBm (S9), 255 -> -13 dBm (S9+60)
  if (raw <= 130) {
    return Math.round(-127 + (raw / 130) * 54);
  }
  return Math.round(-73 + ((raw - 130) / 125) * 60);
}

export function rawSwrToRatio(raw: number): number {
  // 0 -> 1.0, 64 -> 1.5, 128 -> 2.0, 192 -> 3.0, 255 -> 5.0
  if (raw <= 0) return 1.0;
  if (raw <= 64) return Number((1.0 + (raw / 64) * 0.5).toFixed(2));
  if (raw <= 128) return Number((1.5 + ((raw - 64) / 64) * 0.5).toFixed(2));
  if (raw <= 192) return Number((2.0 + ((raw - 128) / 64) * 1.0).toFixed(2));
  return Number((3.0 + ((raw - 192) / 63) * 2.0).toFixed(2));
}

export function rawPoToWatts(raw: number, maxWatts: number): number {
  const norm = Math.max(0, Math.min(255, raw)) / 255;
  return Math.round(norm * maxWatts);
}

export function parseCatResponse(
  frame: string,
  state: RadioState
): Partial<RadioState> | null {
  if (!frame.endsWith(';') || frame.length < 3) return null;
  const body = frame.slice(0, -1);
  const cmd = body.slice(0, 2).toUpperCase();
  const args = body.slice(2);

  switch (cmd) {
    case 'FA': {
      const hz = parseInt(args, 10);
      if (!Number.isNaN(hz)) return { vfoAHz: hz };
      return null;
    }
    case 'FB': {
      const hz = parseInt(args, 10);
      if (!Number.isNaN(hz)) return { vfoBHz: hz };
      return null;
    }
    case 'MD': {
      if (args.length >= 2) {
        const vfo = args[0];
        const mode = args[1].toUpperCase() as RadioModeCode;
        if (MODE_LABELS[mode]) {
          if (vfo === '0') {
            return {
              modeA: mode,
              filterWidthLabel: getFilterWidthLabel(mode, state.filterWidthCode),
            };
          }
          if (vfo === '1') {
            return { modeB: mode };
          }
        }
      }
      return null;
    }
    case 'PC': {
      if (state.model === 'FTX-1' && args.length === 4) {
        const head = args[0];
        const watts = parseInt(args.slice(1, 4), 10);
        if (!Number.isNaN(watts)) {
          return {
            rfPowerWatts: watts,
            maxPowerWatts: head === '1' ? 10 : 100,
            ftx1HeadType: head === '1' ? 'field' : 'optima',
          };
        }
      } else if (args.length === 3) {
        const watts = parseInt(args, 10);
        if (!Number.isNaN(watts)) {
          return { rfPowerWatts: watts };
        }
      }
      return null;
    }
    case 'AI': {
      if (args === '0' || args === '1') {
        return { aiEnabled: args === '1' };
      }
      return null;
    }
    case 'PS': {
      if (args === '0') {
        return {
          powerOn: false,
          txActive: false,
          moxActive: false,
          poMeterRaw: 0,
          poWatts: 0,
          swrRaw: 0,
          swrRatio: 1.0,
          alcRaw: 0,
        };
      }
      if (args === '1') {
        return { powerOn: true };
      }
      return null;
    }
    case 'ID': {
      return { radioId: args };
    }
    case 'VE': {
      if (args.length >= 5) {
        return { firmwareVersion: `${args.slice(1, 3)}.${args.slice(3, 5)}` };
      }
      return null;
    }
    case 'ST': {
      if (args === '0' || args === '1') {
        return { split: args === '1' };
      }
      return null;
    }
    case 'FT': {
      if (args === '0' || args === '1') {
        return { txOnSub: args === '1', split: args === '1' ? true : state.split };
      }
      return null;
    }
    case 'TX': {
      if (args === '0' || args === '1' || args === '2') {
        const active = args !== '0';
        return {
          txActive: active,
          ...(active ? {} : { poMeterRaw: 0, poWatts: 0, swrRaw: 0, swrRatio: 1.0, alcRaw: 0 }),
        };
      }
      return null;
    }
    case 'MX': {
      if (args === '0' || args === '1') {
        return { moxActive: args === '1', txActive: args === '1' ? true : state.txActive };
      }
      return null;
    }
    case 'AC': {
      if (args.length >= 3) {
        const p3 = args[2];
        if (p3 === '0') return { atuState: 'off' };
        if (p3 === '1') return { atuState: 'on' };
        if (p3 === '2' || p3 === '3') return { atuState: 'tuning' };
      }
      return null;
    }
    case 'EX': {
      // FTX-1 Optima SPA-1 HF ANT SELECT: EX0307040; (ANT1) / EX0307041; (ANT2)
      if (args.startsWith('030704') && args.length >= 7) {
        if (args[6] === '0') return { antennaPort: 1 };
        if (args[6] === '1') return { antennaPort: 2 };
      }
      return null;
    }
    case 'SH': {
      if (args.length >= 4 && args[0] === '0') {
        const code = parseInt(args.slice(2, 4), 10);
        if (!Number.isNaN(code)) {
          return {
            filterWidthCode: code,
            filterWidthLabel: getFilterWidthLabel(state.modeA, code),
          };
        }
      }
      return null;
    }
    case 'NA': {
      if (args.length >= 2 && args[0] === '0') {
        return { narrow: args[1] === '1' };
      }
      return null;
    }
    case 'IS': {
      if (args.length >= 7 && args[0] === '0') {
        const sign = args[2] === '-' ? -1 : 1;
        const val = parseInt(args.slice(3, 7), 10);
        if (!Number.isNaN(val)) {
          return { ifShiftHz: sign * val };
        }
      }
      return null;
    }
    case 'BC': {
      if (args.length >= 2 && args[0] === '0') {
        return { autoNotch: args[1] === '1' };
      }
      return null;
    }
    case 'BP': {
      if (args.length >= 5 && args[0] === '0') {
        const p2 = args[1];
        const p3 = parseInt(args.slice(2, 5), 10);
        if (!Number.isNaN(p3)) {
          if (p2 === '0') return { manualNotch: p3 === 1 };
          if (p2 === '1') return { manualNotchHz: p3 * 10 };
        }
      }
      return null;
    }
    case 'NR': {
      if (args.length >= 2 && args[0] === '0') {
        if (args[1] === '0') return { dnrLevel: 0 };
        if (args[1] === '1' && state.dnrLevel === 0) return { dnrLevel: 3 };
      }
      return null;
    }
    case 'RL': {
      if (args.length >= 3 && args[0] === '0') {
        const lvl = parseInt(args.slice(1, 3), 10);
        if (!Number.isNaN(lvl)) return { dnrLevel: lvl };
      }
      return null;
    }
    case 'NL': {
      if (args.length >= 4 && args[0] === '0') {
        const lvl = parseInt(args.slice(1, 4), 10);
        if (!Number.isNaN(lvl)) return { nbLevel: lvl };
      }
      return null;
    }
    case 'PA': {
      if (args.length >= 2 && args[0] === '0') {
        const v = parseInt(args[1], 10);
        if (v === 0 || v === 1 || v === 2) return { preamp: v };
      }
      return null;
    }
    case 'RA': {
      if (args.length >= 2 && args[0] === '0') {
        const v = parseInt(args[1], 10);
        if (v === 0 || v === 1 || v === 2 || v === 3) return { attenuator: v };
      }
      return null;
    }
    case 'GT': {
      if (args.length >= 2 && args[0] === '0') {
        const v = parseInt(args[1], 10);
        // Answer values 4/5/6 map to AUTO
        if (v === 0 || v === 1 || v === 2 || v === 3) return { agcMode: v };
        if (v >= 4 && v <= 6) return { agcMode: 4 };
      }
      return null;
    }
    case 'AG': {
      if (args.length >= 4 && args[0] === '0') {
        const v = parseInt(args.slice(1, 4), 10);
        if (!Number.isNaN(v)) return { afGain: v };
      }
      return null;
    }
    case 'RG': {
      if (args.length >= 4 && args[0] === '0') {
        const v = parseInt(args.slice(1, 4), 10);
        if (!Number.isNaN(v)) return { rfGain: v };
      }
      return null;
    }
    case 'MG': {
      const v = parseInt(args, 10);
      if (!Number.isNaN(v)) return { micGain: v };
      return null;
    }
    case 'SM': {
      if (args.length >= 4 && args[0] === '0') {
        const raw = parseInt(args.slice(1, 4), 10);
        if (!Number.isNaN(raw)) {
          return { sMeterRaw: raw, sMeterDbm: rawSMeterToDbm(raw) };
        }
      }
      return null;
    }
    case 'RM': {
      if (args.length >= 4) {
        const meterId = args[0];
        const raw = parseInt(args.slice(1, 4), 10);
        if (Number.isNaN(raw)) return null;
        if (meterId === '1') {
          return { sMeterRaw: raw, sMeterDbm: rawSMeterToDbm(raw) };
        }
        if (meterId === '4') {
          return { alcRaw: raw };
        }
        if (meterId === '5') {
          return {
            poMeterRaw: raw,
            poWatts: rawPoToWatts(raw, state.maxPowerWatts),
          };
        }
        if (meterId === '6') {
          const ratio = rawSwrToRatio(raw);
          return {
            swrRaw: raw,
            swrRatio: ratio,
            hiSwr: ratio >= 3.0,
          };
        }
        if (meterId === '8') {
          // 0-255 roughly maps 0-16.0V
          return { vddVolts: Number(((raw / 255) * 16.0).toFixed(1)) };
        }
      }
      return null;
    }
    case 'RI': {
      // FTX-1 Radio Information RI P1 P2 P3 P4 P5 P6 P7 P8;
      if (args.length >= 8) {
        const hiSwr = args[1] === '1';
        const tx = args[3] === '1';
        const tuning = args[5] === '1';
        return {
          hiSwr,
          txActive: tx,
          ...(tuning
            ? { atuState: 'tuning' as const }
            : state.atuState === 'tuning'
              ? { atuState: 'on' as const }
              : {}),
        };
      }
      return null;
    }
    default:
      return null;
  }
}

export const BAND_SELECT_MAP: Array<{
  label: string;
  code: string;
  defaultHz: number;
  ftx1Only?: boolean;
}> = [
  { label: '160m', code: '00', defaultHz: 1_840_000 },
  { label: '80m', code: '01', defaultHz: 3_573_000 },
  { label: '60m', code: '02', defaultHz: 5_357_000 },
  { label: '40m', code: '03', defaultHz: 7_074_000 },
  { label: '30m', code: '04', defaultHz: 10_136_000 },
  { label: '20m', code: '05', defaultHz: 14_250_000 },
  { label: '17m', code: '06', defaultHz: 18_100_000 },
  { label: '15m', code: '07', defaultHz: 21_250_000 },
  { label: '12m', code: '08', defaultHz: 24_915_000 },
  { label: '10m', code: '09', defaultHz: 28_400_000 },
  { label: '6m', code: '10', defaultHz: 50_313_000 },
  { label: '2m', code: '13', defaultHz: 144_200_000, ftx1Only: true },
  { label: '70cm', code: '14', defaultHz: 432_100_000, ftx1Only: true },
];
