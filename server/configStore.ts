import fs from 'node:fs/promises';
import path from 'node:path';
import type { RadioProfile } from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');

const SERIAL_PORT_REGEX =
  /^(virtual|\/dev\/(serial\/by-id\/[A-Za-z0-9._:@+,=-]+|ttyUSB\d+|ttyACM\d+))$/;
const ALSA_DEVICE_REGEX = /^(default|plughw:\d+(,\d+)?|hw:\d+(,\d+)?)$/;

export const DEFAULT_PROFILES: RadioProfile[] = [
  {
    id: 'ftx1-primary',
    name: 'Yaesu FTX-1 (Optima / Field)',
    model: 'FTX-1',
    transport: 'virtual',
    enhancedPort: '/dev/serial/by-id/usb-Silicon_Labs_CP2105_Dual_USB_to_UART_Bridge_Controller_FTX1-if00-port0',
    standardPort: '/dev/serial/by-id/usb-Silicon_Labs_CP2105_Dual_USB_to_UART_Bridge_Controller_FTX1-if01-port0',
    baudRate: 38400,
    stopBits: 1,
    pttKeyingPin: 'RTS',
    cwKeyingPin: 'DTR',
    alsaCaptureDevice: 'plughw:1,0',
    alsaPlaybackDevice: 'plughw:1,0',
    ftx1HeadType: 'optima',
    autoInformation: true,
    autoPowerOffMinutes: 0,
    txTimeoutSec: 180,
    squelchGateMode: 'auto',
  },
  {
    id: 'ft710-shack',
    name: 'Yaesu FT-710 AESS',
    model: 'FT-710',
    transport: 'virtual',
    enhancedPort: '/dev/serial/by-id/usb-Silicon_Labs_CP2105_Dual_USB_to_UART_Bridge_Controller_FT710-if00-port0',
    standardPort: '/dev/serial/by-id/usb-Silicon_Labs_CP2105_Dual_USB_to_UART_Bridge_Controller_FT710-if01-port0',
    baudRate: 38400,
    stopBits: 1,
    pttKeyingPin: 'RTS',
    cwKeyingPin: 'OFF',
    alsaCaptureDevice: 'plughw:2,0',
    alsaPlaybackDevice: 'plughw:2,0',
    ftx1HeadType: 'optima',
    autoInformation: true,
    autoPowerOffMinutes: 0,
    txTimeoutSec: 180,
    squelchGateMode: 'auto',
  },
  {
    id: 'ftdx3000-shack',
    name: 'Yaesu FTDX-3000',
    model: 'FTDX-3000',
    transport: 'virtual',
    enhancedPort: '/dev/serial/by-id/usb-Silicon_Labs_CP2105_Dual_USB_to_UART_Bridge_Controller_FTDX3000-if00-port0',
    standardPort: '/dev/serial/by-id/usb-Silicon_Labs_CP2105_Dual_USB_to_UART_Bridge_Controller_FTDX3000-if01-port0',
    baudRate: 38400,
    stopBits: 2,
    pttKeyingPin: 'RTS',
    cwKeyingPin: 'OFF',
    alsaCaptureDevice: 'plughw:3,0',
    alsaPlaybackDevice: 'plughw:3,0',
    ftx1HeadType: 'optima',
    autoInformation: true,
    autoPowerOffMinutes: 0,
    txTimeoutSec: 180,
    squelchGateMode: 'auto',
  },
];

export function validateProfilePatch(
  existing: RadioProfile,
  patch: Partial<RadioProfile>
): RadioProfile {
  const next: RadioProfile = { ...existing };

  if (typeof patch.name === 'string' && patch.name.trim().length > 0 && patch.name.length <= 64) {
    next.name = patch.name.trim();
  }
  if (patch.model === 'FT-710' || patch.model === 'FTX-1' || patch.model === 'FTDX-3000') {
    next.model = patch.model;
  }
  if (patch.transport === 'serial' || patch.transport === 'virtual') {
    next.transport = patch.transport;
  }
  if (
    typeof patch.enhancedPort === 'string' &&
    !patch.enhancedPort.includes('..') &&
    SERIAL_PORT_REGEX.test(patch.enhancedPort.trim())
  ) {
    next.enhancedPort = patch.enhancedPort.trim();
  }
  if (typeof patch.standardPort === 'string') {
    const trimmed = patch.standardPort.trim();
    if (trimmed === '' || (!trimmed.includes('..') && SERIAL_PORT_REGEX.test(trimmed))) {
      next.standardPort = trimmed;
    }
  }
  if (
    patch.baudRate === 4800 ||
    patch.baudRate === 9600 ||
    patch.baudRate === 19200 ||
    patch.baudRate === 38400 ||
    patch.baudRate === 115200
  ) {
    next.baudRate = patch.baudRate;
  }
  if (patch.stopBits === 1 || patch.stopBits === 2) {
    next.stopBits = patch.stopBits;
  }
  if (patch.pttKeyingPin === 'OFF' || patch.pttKeyingPin === 'RTS' || patch.pttKeyingPin === 'DTR') {
    next.pttKeyingPin = patch.pttKeyingPin;
  }
  if (patch.cwKeyingPin === 'OFF' || patch.cwKeyingPin === 'RTS' || patch.cwKeyingPin === 'DTR') {
    next.cwKeyingPin = patch.cwKeyingPin;
  }
  if (typeof patch.alsaCaptureDevice === 'string' && ALSA_DEVICE_REGEX.test(patch.alsaCaptureDevice.trim())) {
    next.alsaCaptureDevice = patch.alsaCaptureDevice.trim();
  }
  if (typeof patch.alsaPlaybackDevice === 'string' && ALSA_DEVICE_REGEX.test(patch.alsaPlaybackDevice.trim())) {
    next.alsaPlaybackDevice = patch.alsaPlaybackDevice.trim();
  }
  if (patch.ftx1HeadType === 'field' || patch.ftx1HeadType === 'optima') {
    next.ftx1HeadType = patch.ftx1HeadType;
  }
  if (typeof patch.autoInformation === 'boolean') {
    next.autoInformation = patch.autoInformation;
  }
  if (typeof patch.autoPowerOffMinutes === 'number' && Number.isFinite(patch.autoPowerOffMinutes)) {
    const m = Math.round(patch.autoPowerOffMinutes);
    next.autoPowerOffMinutes = m <= 0 ? 0 : Math.min(480, m);
  }
  if (typeof patch.txTimeoutSec === 'number' && Number.isFinite(patch.txTimeoutSec)) {
    const s = Math.round(patch.txTimeoutSec);
    next.txTimeoutSec = s <= 0 ? 0 : Math.max(10, Math.min(600, s));
  }
  if (patch.squelchGateMode === 'auto' || patch.squelchGateMode === 'open') {
    next.squelchGateMode = patch.squelchGateMode;
  }

  return next;
}

export async function loadProfiles(): Promise<RadioProfile[]> {
  try {
    const raw = await fs.readFile(PROFILES_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const normalized: RadioProfile[] = parsed.map((p: RadioProfile) => ({
        ...p,
        autoPowerOffMinutes: typeof p.autoPowerOffMinutes === 'number' ? p.autoPowerOffMinutes : 0,
        txTimeoutSec: typeof p.txTimeoutSec === 'number' ? p.txTimeoutSec : 180,
        squelchGateMode: p.squelchGateMode === 'open' ? 'open' : 'auto',
      }));
      // Automatically append FTDX-3000 profile for existing installations without overwriting user bindings
      if (!normalized.some((p) => p.model === 'FTDX-3000')) {
        const ftdxDefault = DEFAULT_PROFILES.find((p) => p.model === 'FTDX-3000');
        if (ftdxDefault) {
          normalized.push({ ...ftdxDefault });
          await saveProfiles(normalized);
        }
      }
      return normalized;
    }
  } catch {
    // Initialize defaults on first boot
  }
  await saveProfiles(DEFAULT_PROFILES);
  return DEFAULT_PROFILES.map((p) => ({ ...p }));
}

export async function saveProfiles(profiles: RadioProfile[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(PROFILES_FILE, JSON.stringify(profiles, null, 2), 'utf8');
}
