> [!WARNING]
> **Experimental Software — Use at Your Own Risk**
>
> This project is experimental and intended for amateur radio use only. Because it directly controls transceiver CAT commands and PTT keying, please test carefully and verify your radio settings before transmitting. Provided "as is" without warranty of any kind; the developer is not responsible for any hardware damage, misconfiguration, or lost data.

# Yaesu SCU-Web Console (FT-710 & FTX-1)

Self-hosted Raspberry Pi 4 remote control and low-latency audio server for **Yaesu FT-710** and **Yaesu FTX-1** transceivers over USB.

**GitHub Repository:** https://github.com/shawpbx/WebUI-Console-for-Yaesu

## Directory Structure

```text
.
├── install.sh                    # Single-script Raspberry Pi 4 (Debian 64-bit) installer & systemd setup
├── package.json                  # Dependencies and scripts (dev / build / start)
├── server.ts                     # Express HTTP + WebSocket control & binary audio server (port 3000)
├── server/
│   ├── auth.ts                   # scrypt password hashing, first-run claim, static token & HMAC sessions
│   ├── audioBridge.ts            # Low-latency ALSA arecord/aplay USB Audio CODEC bridge + virtual monitor
│   ├── catProtocol.ts            # Yaesu ASCII CAT builder/parser (FT-710 & FTX-1 2507-B manual verified)
│   ├── configStore.ts            # Radio profile persistence & strict serial/ALSA device validation
│   ├── hardwareScanner.ts        # /dev/serial/by-id CP210x dual UART & ALSA CODEC auto-detection
│   ├── radioManager.ts           # Multi-radio exclusive switcher, CAT queue, AI1 sync, 1.5s PTT watchdog
│   ├── types.ts                  # Shared backend types
│   └── virtualRig.ts             # Protocol-accurate bench transceiver for testing without USB hardware
└── src/
    ├── App.tsx                   # SCU-LAN10 workspace shell, WS client, heartbeat ping, audio routing
    ├── types.ts                  # Frontend types, modes, filter tables, band charts
    ├── utils/audioEngine.ts      # Web Audio RX jitter buffer, AF-FFT analyser, and TX mic PCM capture
    └── components/
        ├── LoginScreen.tsx       # Password / token login & initial station password claim screen
        ├── VfoDisplay.tsx        # Dual VFO-A/VFO-B click & scroll-wheel tuning, Quick Split, A=B, Swap
        ├── MeterPanel.tsx        # Real-time S-Meter, RF Power, SWR, ALC, VDD & AF-FFT passband canvas
        ├── DspControlDeck.tsx    # Mode selector (incl. C4FM on FTX-1), RF power, filters, Notch, DNR, ATU
        ├── AudioPttDeck.tsx      # PTT Hold / MOX, Dead-Man guard, RX/TX gain sliders, CAT terminal
        └── HardwareSetupModal.tsx# USB CP210x & ALSA scanner, FT-710/FTX-1 profile editor, install.sh view
```

---

## How to Install on a Raspberry Pi 4

### 1. Prerequisites
- **Raspberry Pi 4** running **Raspberry Pi OS (64-bit)** or **Debian 64-bit** (Bookworm or newer).
- **USB data cable** connecting your **Yaesu FT-710** (USB-B) and/or **Yaesu FTX-1** (USB-C) to the Raspberry Pi's USB ports.
- **Yaesu FTX-1 Firmware**: Ensure MAIN firmware is **Ver. 1.08 or later** (`[FUNC]` → `EXTENSION SETTING` → `SOFT VERSION`), as earlier versions do not support CAT over USB.

### 2. Copy the Project to the Raspberry Pi
SSH into your Raspberry Pi and clone the repository:

```bash
git clone https://github.com/shawpbx/WebUI-Console-for-Yaesu.git ~/WebUI-Console-for-Yaesu
cd ~/WebUI-Console-for-Yaesu
```

### 3. Run the Single-Script Installer
Run `install.sh` with `sudo`:

```bash
chmod +x install.sh
sudo bash install.sh
```

The installer automatically:
1. Installs required Debian packages (`alsa-utils`, `libasound2-dev`, `libopus0`, `libopus-dev`, `opus-tools`, `build-essential`, `python3`, `udev`).
2. Installs **Node.js 22 LTS** if Node.js 20+ is not already present.
3. Adds your user to the `dialout` (serial ports) and `audio` (ALSA) groups.
4. Installs `/etc/udev/rules.d/99-yaesu-cp210x.rules` for Silicon Labs CP210x Dual UART bridges (`10c4:ea70` / `10c4:ea60`).
5. Runs `npm install` and `npm run build`.
6. Generates `.env` with a cryptographically random `SESSION_SECRET`.
7. Creates, enables, and starts the `yaesu-webui.service` systemd unit so the server starts automatically on boot.

### 4. Verify USB Serial & Audio Detection
Plug in your radio(s), power them on, and confirm Linux sees the CP210x UART pair and USB Audio CODEC:

```bash
ls -l /dev/serial/by-id/
arecord -l
aplay -l
```

You should see two Silicon Labs CP210x entries per radio (`if00` = Enhanced CAT, `if01` = Standard PTT/CW keying) and a `USB Audio CODEC` card in `arecord -l` / `aplay -l`.

### 5. Recommended Transceiver Menu Settings
Configure these settings on your Yaesu radio so USB CAT and USB audio work cleanly:

**Yaesu FTX-1:**
- `OPERATION SETTING` → `GENERAL` → `CAT-1 RATE`: `38400 bps` (or `115200 bps` to match your WebUI profile)
- `OPERATION SETTING` → `GENERAL` → `CAT-1 CAT-3 STOP BIT`: `1 bit`
- `RADIO SETTING` → `MODE SSB` / `MODE DATA` / `MODE FM` → `MOD SOURCE`: `USB` (or `AUTO`)
- `RADIO SETTING` → `MODE SSB` / `MODE DATA` → `RPTT SELECT`: `RTS` (if using Standard port RTS keying, or `OFF` for CAT-only TX)

**Yaesu FT-710:**
- `OPERATION SETTING` → `GENERAL` → `CAT-1 RATE`: `38400 bps` (or `115200 bps`)
- `RADIO SETTING` → `MODE SSB` / `MODE DATA` → `SSB MOD SOURCE` / `DATA MOD SOURCE`: `REAR` → `USB`
- `RADIO SETTING` → `MODE SSB` / `MODE DATA` → `RPTT SELECT`: `RTS` (or `OFF` for CAT-only TX)

### 6. First Login & Radio Binding
1. Open `http://<raspberry-pi-ip>:3000` in your browser.
2. Create your station password on the initial setup screen (or set `RIG_AUTH_PASSWORD` in `.env` and restart the service).
3. Click **Configure** (or **Hardware & Pi Setup**) in the top bar.
4. Open the **USB Serial & ALSA Scan** tab and click **Rescan USB & Audio**.
5. Click **Bind to FT-710 / FTX-1** on the detected Silicon Labs CP210x pair and **Use CODEC** on the matching ALSA `USB Audio CODEC`.
6. Under **Radio Profiles**, confirm Transport Mode is set to **USB Serial + ALSA Hardware**, match the baud rate (`38400` or `115200`), and click **Save Profile**.

### 7. Remote Access (WireGuard / Tailscale)
For secure operation away from your shack without exposing port 3000 directly to the public internet, install **Tailscale** or **WireGuard** on the Raspberry Pi and connect via your private tunnel IP:

```bash
# Example with Tailscale:
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

Then browse to `http://<pi-tailscale-ip>:3000`. Note: browser microphone capture (`getUserMedia`) for remote TX voice requires either `localhost` or HTTPS (for example via `tailscale serve https / http://127.0.0.1:3000` or a local Caddy/Nginx TLS reverse proxy).

### 8. Managing the Service

```bash
# Check server status
sudo systemctl status yaesu-webui

# Follow live logs
sudo journalctl -u yaesu-webui -f

# Restart after editing .env
sudo systemctl restart yaesu-webui

# Stop or disable boot autostart
sudo systemctl stop yaesu-webui
sudo systemctl disable yaesu-webui
```
