export type RadioModel = 'FT-710' | 'FTX-1' | 'FTDX-3000';

export type TransportMode = 'serial' | 'virtual';

export type KeyingPin = 'OFF' | 'RTS' | 'DTR';

export type BaudRate = 4800 | 9600 | 19200 | 38400 | 115200;

export type RepeaterShift = 'simplex' | 'plus' | 'minus';

export type ToneMode = 'off' | 'enc' | 'tsq' | 'dcs';

export type SquelchGateMode = 'auto' | 'open';

export interface MemoryChannel {
  channel: number; // 1 - 99
  frequencyHz: number;
  mode: RadioModeCode;
  shift: RepeaterShift;
  toneMode: ToneMode;
  tag: string;
  empty?: boolean;
}

export type RadioModeCode =
  | '1' // LSB
  | '2' // USB
  | '3' // CW-U
  | '4' // FM
  | '5' // AM
  | '6' // RTTY-L
  | '7' // CW-L
  | '8' // DATA-L
  | '9' // RTTY-U
  | 'A' // DATA-FM
  | 'B' // FM-N
  | 'C' // DATA-U
  | 'D' // AM-N
  | 'E' // PSK
  | 'F' // DATA-FM-N
  | 'H' // C4FM-DN (FTX-1)
  | 'I'; // C4FM-VW (FTX-1)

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
  ftx1HeadType: 'field' | 'optima'; // 10W field head vs 100W SPA-1 optima
  autoInformation: boolean;
  autoPowerOffMinutes?: number; // 0 = disabled, 1-480 min inactivity power-off
  txTimeoutSec?: number; // 0 = disabled, 10-600 sec transmit TOT (default 180)
  squelchGateMode?: SquelchGateMode; // 'auto' = BY; audio gate, 'open' = always open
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
  filterWidthCode: number; // SH P3: 00-23
  filterWidthLabel: string;
  narrow: boolean;
  ifShiftHz: number; // -1200 to +1200
  autoNotch: boolean; // BC
  manualNotch: boolean; // BP P2=0
  manualNotchHz: number; // BP P2=1 (10-3200)
  dnrLevel: number; // RL (0 = OFF, 1-10 FTX-1 / 1-15 FT-710)
  dnrMax: number;
  nbLevel: number; // NL (0 = OFF, 1-10)
  preamp: 0 | 1 | 2; // PA0: 0=IPO, 1=AMP1, 2=AMP2
  attenuator: 0 | 1 | 2 | 3; // RA0: 0=OFF, 1=ON/6dB, 2=12dB, 3=18dB
  agcMode: 0 | 1 | 2 | 3 | 4; // GT0: 0=OFF, 1=FAST, 2=MID, 3=SLOW, 4=AUTO
  atuState: 'off' | 'on' | 'tuning';
  antennaPort: 1 | 2 | 3; // FTX-1 Optima SPA-1 (1-2 via EX030704) or FTDX-3000 (1-3 via AN0)
  repeaterShift: RepeaterShift; // OS0: 0=simplex, 1=plus, 2=minus
  repeaterOffsetKHz: number; // Band-plan or custom offset in kHz (100/500/600/5000)
  toneMode: ToneMode; // CT0: off, enc, tsq, dcs
  ctcssIndex: number; // CN00: 000-049 (67.0 - 254.1 Hz)
  dcsIndex: number; // CN01: 000-103 (023 - 754)
  vfoMemoryMode: 'vfo' | 'memory'; // VM0: 00=VFO, 11=Memory
  memoryChannel: number; // Active MC channel (1-99)
  memoryScanning: boolean;
  memoryScanProgress: { current: number; total: number } | null;
  afGain: number; // 0-255 (radio AG0)
  rfGain: number; // 0-255 (radio RG0)
  squelch: number; // 0-100 (radio SQ0)
  rxBusy: boolean; // BY; P1: true = squelch/TSQ open (BY10;), false = closed (BY00;)
  squelchGateMode: SquelchGateMode; // 'auto' = mute RX audio when BY; is 0, 'open' = bypass
  squelchMuted: boolean; // Active RX audio gate mute state
  micGain: number; // 0-100 (radio MG)
  rxAudioGain: number; // 0-150% bridge gain
  txAudioGain: number; // 0-150% bridge gain
  txActive: boolean;
  moxActive: boolean;
  hiSwr: boolean;
  sMeterRaw: number; // 0-255
  sMeterDbm: number;
  poMeterRaw: number; // 0-255
  poWatts: number;
  swrRaw: number; // 0-255
  swrRatio: number; // 1.0 - 5.0
  alcRaw: number; // 0-255
  vddVolts: number;
  pttWatchdogTripped: boolean;
  txTimeoutSec: number; // 0 = disabled, 10-600s
  txElapsedSec: number;
  txTimeoutTripped: boolean;
  autoPowerOffMinutes: number; // 0 = disabled, 1-480 min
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
