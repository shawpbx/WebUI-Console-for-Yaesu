export type RadioModel = 'FT-710' | 'FTX-1';
export type TransportMode = 'serial' | 'virtual';
export type KeyingPin = 'OFF' | 'RTS' | 'DTR';
export type BaudRate = 38400 | 115200;

export type RadioModeCode =
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'A'
  | 'B'
  | 'C'
  | 'D'
  | 'E'
  | 'F'
  | 'H'
  | 'I';

export interface RadioProfile {
  id: string;
  name: string;
  model: RadioModel;
  transport: TransportMode;
  enhancedPort: string;
  standardPort: string;
  baudRate: BaudRate;
  stopBits: 1 | 2;
  pttKeyingPin: KeyingPin;
  cwKeyingPin: KeyingPin;
  alsaCaptureDevice: string;
  alsaPlaybackDevice: string;
  ftx1HeadType: 'field' | 'optima';
  autoInformation: boolean;
  autoPowerOffMinutes?: number;
  txTimeoutSec?: number;
}

export interface DetectedSerialPort {
  path: string;
  realPath: string;
  byIdName: string;
  interfaceRole: 'enhanced' | 'standard' | 'unknown';
  isSiliconLabs: boolean;
  serialGroup: string;
}

export interface DetectedCp210xPair {
  serialGroup: string;
  label: string;
  enhancedPort: string;
  standardPort: string;
}

export interface DetectedAlsaDevice {
  id: string;
  cardIndex: number;
  deviceIndex: number;
  name: string;
  direction: 'capture' | 'playback';
  isUsbAudioCodec: boolean;
}

export interface HardwareScanResult {
  scannedAt: number;
  platform: string;
  serialPorts: DetectedSerialPort[];
  cp210xPairs: DetectedCp210xPair[];
  alsaCapture: DetectedAlsaDevice[];
  alsaPlayback: DetectedAlsaDevice[];
}

export interface RadioState {
  profileId: string;
  model: RadioModel;
  ftx1HeadType: 'field' | 'optima';
  transport: TransportMode;
  connected: boolean;
  powerOn: boolean;
  radioId: string;
  firmwareVersion: string;
  aiEnabled: boolean;
  vfoAHz: number;
  vfoBHz: number;
  modeA: RadioModeCode;
  modeB: RadioModeCode;
  split: boolean;
  txOnSub: boolean;
  rfPowerWatts: number;
  maxPowerWatts: number;
  minPowerWatts: number;
  filterWidthCode: number;
  filterWidthLabel: string;
  narrow: boolean;
  ifShiftHz: number;
  autoNotch: boolean;
  manualNotch: boolean;
  manualNotchHz: number;
  dnrLevel: number;
  dnrMax: number;
  nbLevel: number;
  preamp: 0 | 1 | 2;
  attenuator: 0 | 1 | 2 | 3;
  agcMode: 0 | 1 | 2 | 3 | 4;
  atuState: 'off' | 'on' | 'tuning';
  antennaPort: 1 | 2;
  afGain: number;
  rfGain: number;
  micGain: number;
  rxAudioGain: number;
  txAudioGain: number;
  txActive: boolean;
  moxActive: boolean;
  hiSwr: boolean;
  sMeterRaw: number;
  sMeterDbm: number;
  poMeterRaw: number;
  poWatts: number;
  swrRaw: number;
  swrRatio: number;
  alcRaw: number;
  vddVolts: number;
  pttWatchdogTripped: boolean;
  txTimeoutSec: number;
  txElapsedSec: number;
  txTimeoutTripped: boolean;
  autoPowerOffMinutes: number;
  autoPowerOffRemainingSec: number | null;
  autoPowerOffTriggered: boolean;
  lastHeartbeatAgeMs: number;
  audioActive: boolean;
  audioBackend: 'alsa-pcm' | 'virtual-synth' | 'idle';
  sampleRate: number;
  lastError: string | null;
}

export interface CatLogEntry {
  ts: number;
  dir: 'TX' | 'RX' | 'SYS';
  frame: string;
}

export const MODE_OPTIONS: Array<{
  code: RadioModeCode;
  label: string;
  ftx1Only?: boolean;
}> = [
  { code: '1', label: 'LSB' },
  { code: '2', label: 'USB' },
  { code: '3', label: 'CW-U' },
  { code: '7', label: 'CW-L' },
  { code: '5', label: 'AM' },
  { code: '4', label: 'FM' },
  { code: 'C', label: 'DATA-U' },
  { code: '8', label: 'DATA-L' },
  { code: 'H', label: 'C4FM-DN', ftx1Only: true },
  { code: 'I', label: 'C4FM-VW', ftx1Only: true },
];

export const MODE_NAME_MAP: Record<RadioModeCode, string> = {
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

export const BAND_BUTTONS: Array<{
  label: string;
  code: string;
  ftx1Only?: boolean;
}> = [
  { label: '160m', code: '00' },
  { label: '80m', code: '01' },
  { label: '60m', code: '02' },
  { label: '40m', code: '03' },
  { label: '30m', code: '04' },
  { label: '20m', code: '05' },
  { label: '17m', code: '06' },
  { label: '15m', code: '07' },
  { label: '12m', code: '08' },
  { label: '10m', code: '09' },
  { label: '6m', code: '10' },
  { label: '2m', code: '13', ftx1Only: true },
  { label: '70cm', code: '14', ftx1Only: true },
];

export const SSB_FILTER_STEPS: Array<{ code: number; label: string }> = [
  { code: 1, label: '300 Hz' },
  { code: 3, label: '600 Hz' },
  { code: 5, label: '1100 Hz' },
  { code: 7, label: '1500 Hz' },
  { code: 9, label: '1800 Hz' },
  { code: 11, label: '2100 Hz' },
  { code: 13, label: '2400 Hz' },
  { code: 16, label: '2600 Hz' },
  { code: 18, label: '2800 Hz' },
  { code: 20, label: '3000 Hz' },
  { code: 21, label: '3200 Hz' },
  { code: 23, label: '4000 Hz' },
];

export const CW_DATA_FILTER_STEPS: Array<{ code: number; label: string }> = [
  { code: 1, label: '50 Hz' },
  { code: 2, label: '100 Hz' },
  { code: 4, label: '200 Hz' },
  { code: 6, label: '300 Hz' },
  { code: 8, label: '400 Hz' },
  { code: 10, label: '500 Hz' },
  { code: 12, label: '800 Hz' },
  { code: 13, label: '1200 Hz' },
  { code: 15, label: '1700 Hz' },
  { code: 17, label: '2400 Hz' },
  { code: 18, label: '3000 Hz' },
  { code: 21, label: '4000 Hz' },
];
