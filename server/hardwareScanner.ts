import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DetectedAlsaDevice,
  DetectedCp210xPair,
  DetectedSerialPort,
  HardwareScanResult,
} from './types.ts';

const execFileAsync = promisify(execFile);

function classifyInterfaceRole(name: string): 'enhanced' | 'standard' | 'unknown' {
  const lower = name.toLowerCase();
  if (lower.includes('if00') || lower.includes('enhanced')) return 'enhanced';
  if (lower.includes('if01') || lower.includes('standard')) return 'standard';
  return 'unknown';
}

function extractSerialGroup(name: string): string {
  // Strip trailing -if00 / -if01 and -port0 so dual CP210x ports group together cleanly
  return name.replace(/-if0[01].*$/i, '').replace(/-port\d+$/i, '');
}

async function scanSerialById(): Promise<{
  serialPorts: DetectedSerialPort[];
  cp210xPairs: DetectedCp210xPair[];
}> {
  const serialPorts: DetectedSerialPort[] = [];
  const byIdDir = '/dev/serial/by-id';

  try {
    const entries = await fs.readdir(byIdDir);
    for (const entry of entries) {
      const fullPath = path.join(byIdDir, entry);
      let realPath = fullPath;
      try {
        realPath = await fs.realpath(fullPath);
      } catch {
        // Keep symlink path if realpath fails
      }

      const lower = entry.toLowerCase();
      const isSiliconLabs =
        lower.includes('silicon_labs') ||
        lower.includes('cp210');

      serialPorts.push({
        path: fullPath,
        realPath,
        byIdName: entry,
        interfaceRole: classifyInterfaceRole(entry),
        isSiliconLabs,
        serialGroup: extractSerialGroup(entry),
      });
    }
  } catch {
    // /dev/serial/by-id may not exist on systems without USB serial bridges plugged in
  }

  // Fallback check for /dev/ttyUSB* and /dev/ttyACM* if by-id was empty
  if (serialPorts.length === 0) {
    try {
      const devEntries = await fs.readdir('/dev');
      for (const dev of devEntries) {
        if (/^tty(USB|ACM)\d+$/.test(dev)) {
          const fullPath = `/dev/${dev}`;
          serialPorts.push({
            path: fullPath,
            realPath: fullPath,
            byIdName: dev,
            interfaceRole: 'unknown',
            isSiliconLabs: false,
            serialGroup: dev,
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  // Group Silicon Labs CP210x Dual UART bridges into Enhanced + Standard pairs
  const grouped = new Map<string, DetectedSerialPort[]>();
  for (const port of serialPorts) {
    if (!port.isSiliconLabs) continue;
    const list = grouped.get(port.serialGroup) ?? [];
    list.push(port);
    grouped.set(port.serialGroup, list);
  }

  const cp210xPairs: DetectedCp210xPair[] = [];
  for (const [group, ports] of grouped.entries()) {
    const enhanced = ports.find((p) => p.interfaceRole === 'enhanced') ?? ports[0];
    const standard = ports.find((p) => p.interfaceRole === 'standard') ?? ports[1] ?? ports[0];
    if (enhanced) {
      cp210xPairs.push({
        serialGroup: group,
        label: group.replace(/^usb-/, '').replace(/_/g, ' '),
        enhancedPort: enhanced.path,
        standardPort: standard.path,
      });
    }
  }

  return { serialPorts, cp210xPairs };
}

function parseAlsaListOutput(
  stdout: string,
  direction: 'capture' | 'playback'
): DetectedAlsaDevice[] {
  const devices: DetectedAlsaDevice[] = [];
  const lines = stdout.split('\n');
  // Match lines like: card 2: CODEC [USB Audio CODEC], device 0: USB Audio [USB Audio]
  const regex = /^card\s+(\d+):\s+([^\[]+)\[([^\]]+)\],\s+device\s+(\d+):\s+(.+)$/i;

  for (const line of lines) {
    const match = line.trim().match(regex);
    if (!match) continue;
    const cardIndex = parseInt(match[1], 10);
    const cardDesc = match[3].trim();
    const deviceIndex = parseInt(match[4], 10);
    const devDesc = match[5].trim();
    const fullName = `${cardDesc} — ${devDesc}`;
    const lower = fullName.toLowerCase();
    const isUsbAudioCodec =
      lower.includes('usb audio') ||
      lower.includes('c-media') ||
      lower.includes('codec') ||
      lower.includes('pcm290') ||
      lower.includes('yaesu');

    devices.push({
      id: `plughw:${cardIndex},${deviceIndex}`,
      cardIndex,
      deviceIndex,
      name: fullName,
      direction,
      isUsbAudioCodec,
    });
  }

  return devices;
}

async function scanAlsa(direction: 'capture' | 'playback'): Promise<DetectedAlsaDevice[]> {
  const cmd = direction === 'capture' ? 'arecord' : 'aplay';
  try {
    const { stdout } = await execFileAsync(cmd, ['-l'], { timeout: 2500 });
    return parseAlsaListOutput(stdout, direction);
  } catch {
    return [];
  }
}

export async function scanHardware(): Promise<HardwareScanResult> {
  const [{ serialPorts, cp210xPairs }, alsaCapture, alsaPlayback] = await Promise.all([
    scanSerialById(),
    scanAlsa('capture'),
    scanAlsa('playback'),
  ]);

  return {
    scannedAt: Date.now(),
    platform: `${process.platform}/${process.arch}`,
    serialPorts,
    cp210xPairs,
    alsaCapture,
    alsaPlayback,
  };
}
