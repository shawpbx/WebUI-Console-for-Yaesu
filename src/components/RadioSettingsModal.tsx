import React, { useEffect, useState } from 'react';
import { AlertTriangle, BookOpen, X } from 'lucide-react';
import type { RadioModel } from '../types';

interface RadioSettingsModalProps {
  open: boolean;
  activeModel?: RadioModel;
  onClose: () => void;
}

interface SettingRow {
  path: string;
  item: string;
  value: string;
  note: string;
}

const FTX1_SETTINGS: Array<{ section: string; rows: SettingRow[] }> = [
  {
    section: '1. Firmware Requirement',
    rows: [
      {
        path: '[FUNC] → EXTENSION SETTING',
        item: 'SOFT VERSION (MAIN)',
        value: 'Ver. 1.08 or later',
        note: 'USB CAT does not operate on MAIN firmware earlier than Ver. 1.08.',
      },
    ],
  },
  {
    section: '2. CAT Serial Interface (Enhanced COM / CAT-1)',
    rows: [
      {
        path: 'OPERATION SETTING → GENERAL',
        item: 'CAT-1 RATE',
        value: '38400 bps (or 115200 bps)',
        note: 'Must match the Baud Rate configured in your WebUI FTX-1 profile.',
      },
      {
        path: 'OPERATION SETTING → GENERAL',
        item: 'CAT-1 CAT-3 STOP BIT',
        value: '1 bit',
        note: 'Factory default; matches 1 stop bit in the WebUI profile.',
      },
      {
        path: 'OPERATION SETTING → GENERAL',
        item: 'CAT-1 TIME OUT TIMER',
        value: '10 msec (or 100 msec)',
        note: 'Default 10 msec works reliably over USB.',
      },
    ],
  },
  {
    section: '3. USB Audio & PTT Keying (Repeat for MODE SSB, DATA, FM, AM)',
    rows: [
      {
        path: 'RADIO SETTING → MODE SSB / DATA / FM / AM',
        item: 'MOD SOURCE',
        value: 'USB (or AUTO)',
        note: 'Select USB for remote browser microphone TX, or AUTO to keep the local mic active.',
      },
      {
        path: 'RADIO SETTING → MODE SSB / DATA / FM / AM',
        item: 'USB OUT LEVEL',
        value: '50 – 80',
        note: 'RX audio drive into the Raspberry Pi ALSA USB Audio CODEC.',
      },
      {
        path: 'RADIO SETTING → MODE SSB / DATA / FM / AM',
        item: 'USB MOD GAIN',
        value: '40 – 60',
        note: 'TX audio gain from the browser mic; adjust so ALC stays within normal bounds.',
      },
      {
        path: 'RADIO SETTING → MODE SSB / DATA / FM / AM',
        item: 'RPTT SELECT',
        value: 'OFF (or RTS)',
        note: 'Use OFF for pure CAT TX1;/TX0; PTT (recommended). Use RTS only if Standard Port PTT Keying is set to RTS in WebUI.',
      },
    ],
  },
  {
    section: '4. Optional CW Keying & WebUI Profile Match',
    rows: [
      {
        path: 'CW SETTING → MODE CW',
        item: 'PC KEYING / RPTT SELECT',
        value: 'OFF (or DTR / RTS)',
        note: 'Keep OFF unless using Standard COM port (if01) hardware CW/PTT lines.',
      },
      {
        path: 'WebUI → Configure → Radio Profiles',
        item: 'FTX-1 RF Output Stage',
        value: 'Field (5–10 W) or Optima (5–100 W)',
        note: 'Select Field Head Only (PC1xxx;) or SPA-1 Optima (PC2xxx;) so RF power commands match your hardware.',
      },
    ],
  },
];

const FT710_SETTINGS: Array<{ section: string; rows: SettingRow[] }> = [
  {
    section: '1. CAT Serial Interface (Enhanced COM / CAT-1)',
    rows: [
      {
        path: 'OPERATION SETTING → GENERAL',
        item: 'CAT-1 RATE',
        value: '38400 bps (or 115200 bps)',
        note: 'Must match the Baud Rate configured in your WebUI FT-710 profile.',
      },
      {
        path: 'OPERATION SETTING → GENERAL',
        item: 'CAT-1 TIME OUT TIMER',
        value: '10 msec (or 100 msec)',
        note: 'Default 10 msec works reliably over USB.',
      },
      {
        path: 'OPERATION SETTING → GENERAL',
        item: 'CAT-1 STOP BIT',
        value: '1 bit (or 2 bit)',
        note: 'Match the CAT Stop Bits selector in your WebUI FT-710 profile.',
      },
    ],
  },
  {
    section: '2. USB Audio & PTT Keying (Repeat for MODE SSB, DATA, FM, AM)',
    rows: [
      {
        path: 'RADIO SETTING → MODE SSB / AM / FM',
        item: 'SSB / AM / FM MOD SOURCE',
        value: 'REAR',
        note: 'Routes TX audio from the rear USB Audio CODEC instead of the front mic jack.',
      },
      {
        path: 'RADIO SETTING → MODE SSB / DATA / FM / AM',
        item: 'REAR SELECT',
        value: 'USB',
        note: 'Selects the built-in USB Audio CODEC rather than the analog RTTY/DATA jack.',
      },
      {
        path: 'RADIO SETTING → MODE SSB / DATA / FM / AM',
        item: 'USB OUT LEVEL',
        value: '50 – 80',
        note: 'RX audio level sent into the Raspberry Pi ALSA capture device.',
      },
      {
        path: 'RADIO SETTING → MODE SSB / DATA / FM / AM',
        item: 'USB MOD GAIN',
        value: '40 – 60',
        note: 'TX audio drive from the browser mic; adjust while monitoring ALC.',
      },
      {
        path: 'RADIO SETTING → MODE SSB / DATA / FM / AM',
        item: 'RPTT SELECT',
        value: 'OFF (or RTS)',
        note: 'Use OFF for pure CAT TX1;/TX0; PTT (recommended). Use RTS only if Standard Port PTT Keying is set to RTS in WebUI.',
      },
    ],
  },
  {
    section: '3. Optional CW Keying & WebUI Profile Match',
    rows: [
      {
        path: 'CW SETTING → MODE CW',
        item: 'PC KEYING / RPTT SELECT',
        value: 'OFF (or DTR / RTS)',
        note: 'Keep OFF unless keying CW/PTT over the Standard COM port (if01).',
      },
      {
        path: 'WebUI → Configure → USB Serial & ALSA Scan',
        item: 'CP2105 Pair & USB CODEC',
        value: 'if00 (Enhanced) + if01 (Standard)',
        note: 'Bind the CP2105 Dual UART pair and matching USB Audio CODEC card.',
      },
    ],
  },
];

const FTDX3000_SETTINGS: Array<{ section: string; rows: SettingRow[] }> = [
  {
    section: '1. CAT Serial Interface (Rear USB / CP2105 Enhanced COM)',
    rows: [
      {
        path: 'MENU 037',
        item: 'CAT SELECT',
        value: 'USB',
        note: 'Routes CAT commands through the rear USB port instead of the RS-232C DB-9 jack.',
      },
      {
        path: 'MENU 038',
        item: 'CAT RATE',
        value: '38400 bps',
        note: 'Recommended speed (factory default is 4800 bps). Must match the WebUI FTDX-3000 profile.',
      },
      {
        path: 'MENU 039',
        item: 'CAT TOT',
        value: '100 msec',
        note: 'Prevents premature CAT frame timeout over USB bridges.',
      },
      {
        path: 'MENU 040',
        item: 'CAT RTS',
        value: 'DISABLE',
        note: 'Disable RTS hardware flow control on the Enhanced CAT port (use Standard port for PTT if desired).',
      },
    ],
  },
  {
    section: '2. USB Audio CODEC & Modulation Routing (SSB / DATA / FM / AM)',
    rows: [
      {
        path: 'MENU 067 / 075',
        item: 'DATA MODE / DATA IN SELECT',
        value: 'OTHERS / USB',
        note: 'Selects the internal USB Audio CODEC for DATA-U / DATA-L modulation.',
      },
      {
        path: 'MENU 103',
        item: 'SSB MIC SELECT',
        value: 'USB (or REAR)',
        note: 'Routes remote browser / QX-18 microphone audio over USB for SSB voice transmit.',
      },
      {
        path: 'MENU 077 / 078',
        item: 'USB OUT LEVEL / USB MOD GAIN',
        value: '50 – 75',
        note: 'Balances RX audio into Raspberry Pi ALSA and TX drive so ALC stays within scale.',
      },
      {
        path: 'MENU 065 / 102',
        item: 'PC KEYING / SSB PTT SELECT',
        value: 'OFF (or RTS)',
        note: 'Use OFF for pure CAT TX1;/TX0; PTT (recommended), or RTS if Standard COM keying is enabled.',
      },
    ],
  },
  {
    section: '3. WebUI Profile Settings (FTDX-3000 Specifics)',
    rows: [
      {
        path: 'WebUI → Configure → Radio Profiles',
        item: 'CAT Stop Bits & Antennas',
        value: '2 Stop Bits · ANT 1/2/3',
        note: 'FTDX-3000 uses 2 stop bits (8N2), 8-digit FA/FB frequencies, and supports ANT 1 / 2 / 3 via AN0;.',
      },
    ],
  },
];

export const RadioSettingsModal: React.FC<RadioSettingsModalProps> = ({
  open,
  activeModel = 'FTX-1',
  onClose,
}) => {
  const [selectedModel, setSelectedModel] = useState<RadioModel>(activeModel);

  useEffect(() => {
    if (open) {
      setSelectedModel(activeModel);
    }
  }, [open, activeModel]);

  if (!open) return null;

  const sections =
    selectedModel === 'FTX-1'
      ? FTX1_SETTINGS
      : selectedModel === 'FTDX-3000'
        ? FTDX3000_SETTINGS
        : FT710_SETTINGS;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Yaesu Radio Menu Settings Guide"
    >
      <div className="w-full max-w-4xl max-h-[90vh] bg-[#11161F] border border-[#263144] rounded-lg flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#1E2736] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BookOpen className="w-5 h-5 text-sky-400 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Transceiver Menu Settings Guide
              </h2>
              <p className="text-xs text-slate-400">
                Required on-radio menu configuration for USB CAT control and bidirectional USB audio
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close radio settings guide"
            className="p-2 rounded hover:bg-[#1B2331] text-slate-400 hover:text-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Model Tabs */}
        <div className="px-6 pt-3 border-b border-[#1E2736] flex items-center gap-6 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setSelectedModel('FTX-1')}
            className={`pb-3 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              selectedModel === 'FTX-1'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Yaesu FTX-1 (Field / Optima)
          </button>
          <button
            type="button"
            onClick={() => setSelectedModel('FT-710')}
            className={`pb-3 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              selectedModel === 'FT-710'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Yaesu FT-710 (AESS / Field)
          </button>
          <button
            type="button"
            onClick={() => setSelectedModel('FTDX-3000')}
            className={`pb-3 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              selectedModel === 'FTDX-3000'
                ? 'border-sky-400 text-sky-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Yaesu FTDX-3000 (HF / 50 MHz)
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-6">
          {sections.map((section) => (
            <div key={section.section} className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-200 tracking-wide">
                {section.section}
              </h3>
              <div className="border border-[#1E2838] rounded overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#0C1018] border-b border-[#1E2838] text-[11px] font-mono text-slate-400">
                      <th className="py-2 px-3 font-medium">Menu Path</th>
                      <th className="py-2 px-3 font-medium">Setting</th>
                      <th className="py-2 px-3 font-medium">Recommended Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A2332] text-xs">
                    {section.rows.map((row) => (
                      <tr key={`${row.path}-${row.item}`} className="bg-[#0B0F17]">
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400 align-top">
                          {row.path}
                        </td>
                        <td className="py-2.5 px-3 align-top">
                          <div className="font-mono font-semibold text-slate-100">{row.item}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                            {row.note}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold text-sky-300 align-top whitespace-nowrap">
                          {row.value}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          {/* CP2105 EIO Troubleshooting Note */}
          <div className="bg-[#0B0F17] border border-amber-500/40 rounded p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Troubleshooting &ldquo;Input/output error&rdquo; on CP2105 USB Ports
            </div>
            <ul className="list-disc pl-5 space-y-1 text-slate-300 leading-relaxed">
              <li>
                If <code className="text-sky-300">dmesg</code> shows <code className="text-sky-300">failed set request 0x0 status: -110</code> (<code className="text-sky-300">Unable to enable UART</code>), the CP2105 USB chip has timed out. <strong>Unplug and replug the USB cable</strong> (turning the radio off does not power-cycle the CP2105 because the Pi supplies 5V over USB).
              </li>
              <li>
                On Raspberry Pi 4, connect the transceiver directly to a <strong>black USB 2.0 port</strong> rather than the blue USB 3.0 ports, and add a clip-on ferrite choke on the USB cable if dropouts happen during TX.
              </li>
              <li>
                Make sure the transceiver is <strong>powered ON</strong> and re-run <code className="text-sky-300">sudo bash install.sh</code> once so the udev rules disable USB autosuspend on the CP2105 and Yaesu internal hub.
              </li>
              <li>
                Ensure your profile uses <strong>1 Stop Bit</strong> on CP2105 ports and click <strong>Reconnect CAT</strong> after reconnecting the cable.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
