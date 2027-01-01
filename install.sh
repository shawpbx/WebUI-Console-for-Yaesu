#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Yaesu SCU-Web Console — Raspberry Pi (3/4/5 · Debian / Pi OS 64-bit) Installer
# Supports: Yaesu FTX-1, Yaesu FT-710, and Yaesu FTDX-3000
#           (CP210x Dual UART + C-Media / TI PCM2903B USB Audio CODEC)
#
# Usage:
#   sudo bash install.sh                  # Install server + Caddy HTTPS (port 443)
#   sudo bash install.sh --kiosk          # Also enable 7" Maestro Touch Kiosk autostart
#   sudo bash install.sh --no-caddy       # Skip Caddy HTTPS (keep HTTP on port 3000 only)
#   sudo bash install.sh --hostname shack # Use custom https://shack.local hostname
# ==============================================================================

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_NAME="yaesu-webui"
RUN_USER="${SUDO_USER:-$USER}"
NODE_MAJOR="22"

ENABLE_CADDY="${ENABLE_CADDY:-1}"
ENABLE_KIOSK="${ENABLE_KIOSK:-0}"
CUSTOM_HOSTNAME="${CUSTOM_HOSTNAME:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --kiosk)
      ENABLE_KIOSK=1
      shift
      ;;
    --no-caddy)
      ENABLE_CADDY=0
      shift
      ;;
    --hostname)
      if [[ -z "${2:-}" ]]; then
        echo "Error: --hostname requires a value (e.g. --hostname yaesu-pi)"
        exit 1
      fi
      CUSTOM_HOSTNAME="$2"
      shift 2
      ;;
    -h|--help)
      echo "Usage: sudo bash install.sh [--kiosk] [--no-caddy] [--hostname <name>]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1"
      echo "Usage: sudo bash install.sh [--kiosk] [--no-caddy] [--hostname <name>]"
      exit 1
      ;;
  esac
done

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Please run this installer with sudo:"
  echo "  sudo bash install.sh"
  exit 1
fi

RUN_GROUP="$(id -gn "${RUN_USER}")"
RUN_HOME="$(getent passwd "${RUN_USER}" | cut -d: -f6)"
HOST_SHORT="${CUSTOM_HOSTNAME:-$(hostname -s)}"
HOST_SHORT="${HOST_SHORT%.local}"
HOST_LOCAL="${HOST_SHORT}.local"
IP_ADDR="$(hostname -I | awk '{print $1}')"

echo "==> [1/9] Installing system packages (ALSA, Opus, build tools, udev, NSS tools)..."
apt-get update -y
apt-get install -y \
  ca-certificates \
  curl \
  gnupg \
  build-essential \
  python3 \
  alsa-utils \
  libasound2-dev \
  libopus0 \
  libopus-dev \
  opus-tools \
  udev \
  libnss3-tools

echo "==> [2/9] Checking Node.js ${NODE_MAJOR}.x LTS..."
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  CURRENT_MAJOR="$(node -v | sed 's/^v//' | cut -d. -f1)"
  if [[ "$CURRENT_MAJOR" -ge 20 ]]; then
    NEED_NODE=0
    echo "    Found Node.js $(node -v) — keeping existing runtime."
  fi
fi

if [[ "$NEED_NODE" -eq 1 ]]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
  echo "    Installed Node.js $(node -v) and npm $(npm -v)."
fi

echo "==> [3/9] Configuring dialout and audio group permissions for user '${RUN_USER}'..."
usermod -aG dialout,audio "${RUN_USER}"

echo "==> [4/9] Installing udev rules for FTX-1, FT-710, and FTDX-3000 USB UART & Audio..."
cat <<'EOF' >/etc/udev/rules.d/99-yaesu-cp210x.rules
# Silicon Labs CP2105 / CP210x Dual UART Bridge used in Yaesu FTX-1, FT-710, and FTDX-3000
SUBSYSTEM=="tty", ATTRS{idVendor}=="10c4", ATTRS{idProduct}=="ea70", MODE="0660", GROUP="dialout", ENV{ID_MM_DEVICE_IGNORE}="1"
SUBSYSTEM=="tty", ATTRS{idVendor}=="10c4", ATTRS{idProduct}=="ea60", MODE="0660", GROUP="dialout", ENV{ID_MM_DEVICE_IGNORE}="1"

# Disable USB autosuspend on Yaesu transceiver UARTs, internal hubs, and USB Audio CODECs
# Silicon Labs CP2105 / CP210x
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="10c4", ATTR{idProduct}=="ea70", ATTR{power/control}="on"
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="10c4", ATTR{idProduct}=="ea60", ATTR{power/control}="on"
# FTX-1 / FT-710 internal Genesys hub & C-Media USB Audio CODEC
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="05e3", ATTR{idProduct}=="0610", ATTR{power/control}="on"
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="0d8c", ATTR{idProduct}=="0016", ATTR{power/control}="on"
# FTDX-3000 internal TI TUSB2046 hub & Texas Instruments PCM2903B/C USB Audio CODEC
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="0451", ATTR{idProduct}=="2046", ATTR{power/control}="on"
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="08bb", ATTR{idProduct}=="29b3", ATTR{power/control}="on"
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="08bb", ATTR{idProduct}=="29c3", ATTR{power/control}="on"
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="08bb", ATTR{idProduct}=="2903", ATTR{power/control}="on"
EOF
udevadm control --reload-rules
udevadm trigger

echo "==> [5/9] Installing npm dependencies and building production frontend..."
chown -R "${RUN_USER}:${RUN_GROUP}" "${APP_DIR}"
if [[ -d "${RUN_HOME}/.npm" ]]; then
  chown -R "${RUN_USER}:${RUN_GROUP}" "${RUN_HOME}/.npm"
fi
cd "${APP_DIR}"
sudo -H -u "${RUN_USER}" npm install --include=dev
sudo -H -u "${RUN_USER}" npm run build

echo "==> [6/9] Preparing .env configuration..."
if [[ ! -f "${APP_DIR}/.env" ]]; then
  SESSION_SECRET_GEN="$(openssl rand -hex 32)"
  cat <<EOF >"${APP_DIR}/.env"
PORT=3000
NODE_ENV=production
# Leave RIG_AUTH_PASSWORD empty to set it on first web login, or enter a password below:
RIG_AUTH_PASSWORD=
# Optional static bearer token for scripts/WireGuard automation:
RIG_AUTH_TOKEN=
SESSION_SECRET=${SESSION_SECRET_GEN}
AUDIO_SAMPLE_RATE=16000
EOF
  chown "${RUN_USER}:${RUN_GROUP}" "${APP_DIR}/.env"
  chmod 600 "${APP_DIR}/.env"
  echo "    Created ${APP_DIR}/.env with generated SESSION_SECRET."
else
  echo "    Existing .env detected — preserving current settings."
fi

echo "==> [7/9] Creating and enabling systemd service (${SERVICE_NAME}.service)..."
NODE_BIN="$(command -v node)"
cat <<EOF >/etc/systemd/system/${SERVICE_NAME}.service
[Unit]
Description=Yaesu SCU-Web Console (FTX-1, FT-710 & FTDX-3000 CAT + Audio Server)
After=network-online.target sound.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
Group=dialout
SupplementaryGroups=audio
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
Environment=NODE_ENV=production
Environment=TMPDIR=/tmp
ExecStart=${NODE_BIN} ${APP_DIR}/node_modules/.bin/tsx ${APP_DIR}/server.ts
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
PrivateTmp=true
ReadWritePaths=${APP_DIR}

[Install]
WantedBy=multi-user.target
EOF

mkdir -p "${APP_DIR}/data"
chown -R "${RUN_USER}:${RUN_GROUP}" "${APP_DIR}/data"

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}.service"
systemctl restart "${SERVICE_NAME}.service"

CADDY_ACTIVE=0
if [[ "${ENABLE_CADDY}" -eq 1 ]]; then
  echo "==> [8/9] Installing and configuring Caddy HTTPS reverse proxy on port 443..."
  if ! command -v caddy >/dev/null 2>&1; then
    if apt-cache show caddy >/dev/null 2>&1; then
      apt-get install -y caddy
    else
      apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
      apt-get update -y
      apt-get install -y caddy
    fi
  else
    echo "    Found $(caddy version) — updating Caddyfile."
  fi

  SITE_ADDRS="https://localhost, https://${HOST_LOCAL}"
  if [[ -n "${IP_ADDR}" ]]; then
    SITE_ADDRS="${SITE_ADDRS}, https://${IP_ADDR}"
  fi

  cat <<EOF >/etc/caddy/Caddyfile
# Managed by Yaesu SCU-Web Console install.sh
# Serves HTTPS on port 443 (required by browsers for remote microphone / TX audio)
# and transparently proxies HTTP + WebSockets (wss://) to Node on 127.0.0.1:3000.

http:// {
	redir https://{host}{uri} permanent
}

${SITE_ADDRS} {
	tls internal
	reverse_proxy 127.0.0.1:3000
}
EOF

  caddy validate --config /etc/caddy/Caddyfile
  systemctl enable caddy
  systemctl restart caddy
  CADDY_ACTIVE=1

  # Give Caddy a moment to generate its local Root CA, then trust it system-wide & in Chromium
  sleep 2
  CADDY_CA_CERT="/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt"
  if [[ -f "${CADDY_CA_CERT}" ]]; then
    cp "${CADDY_CA_CERT}" /usr/local/share/ca-certificates/yaesu-scu-caddy-root.crt
    update-ca-certificates >/dev/null 2>&1 || true

    cp "${CADDY_CA_CERT}" "${APP_DIR}/data/caddy-root-ca.crt"
    chown "${RUN_USER}:${RUN_GROUP}" "${APP_DIR}/data/caddy-root-ca.crt"
    chmod 644 "${APP_DIR}/data/caddy-root-ca.crt"

    # Import Caddy Root CA into user's Chromium NSS trust database so kiosk has zero TLS warnings
    if command -v certutil >/dev/null 2>&1; then
      NSS_DB="${RUN_HOME}/.pki/nssdb"
      sudo -u "${RUN_USER}" mkdir -p "${NSS_DB}"
      if [[ ! -f "${NSS_DB}/cert9.db" ]]; then
        sudo -u "${RUN_USER}" certutil -d "sql:${NSS_DB}" -N --empty-password || true
      fi
      sudo -u "${RUN_USER}" certutil -d "sql:${NSS_DB}" -D -n "Yaesu SCU-Web Local CA" >/dev/null 2>&1 || true
      sudo -u "${RUN_USER}" certutil -d "sql:${NSS_DB}" -A -t "C,," -n "Yaesu SCU-Web Local CA" -i "${CADDY_CA_CERT}" || true
      echo "    Trusted Caddy local Root CA in system store and Chromium NSS database."
    fi
  fi
else
  echo "==> [8/9] Skipping Caddy HTTPS (--no-caddy specified)."
fi

echo "==> [9/9] Writing Maestro 7\" Touch Console kiosk launcher..."
if [[ "${CADDY_ACTIVE}" -eq 1 ]]; then
  KIOSK_URL="https://localhost/?mode=maestro"
else
  KIOSK_URL="http://localhost:3000/?mode=maestro"
fi

cat <<EOF >"${APP_DIR}/launch-maestro-kiosk.sh"
#!/usr/bin/env bash
set -euo pipefail

URL="${KIOSK_URL}"
BROWSER=""
for bin in chromium chromium-browser google-chrome; do
  if command -v "\$bin" >/dev/null 2>&1; then
    BROWSER="\$(command -v "\$bin")"
    break
  fi
done

if [[ -z "\$BROWSER" ]]; then
  echo "Chromium not found. Install it with: sudo apt install -y chromium"
  exit 1
fi

# Wait up to 20 seconds for the local Yaesu SCU-Web server to come online
for _ in \$(seq 1 20); do
  if curl -skf "\${URL}" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

exec "\$BROWSER" \\
  --kiosk \\
  --noerrdialogs \\
  --disable-infobars \\
  --disable-session-crashed-bubble \\
  --no-first-run \\
  --autoplay-policy=no-user-gesture-required \\
  --touch-events=enabled \\
  --disable-pinch \\
  --overscroll-history-navigation=0 \\
  "\${URL}"
EOF
chmod +x "${APP_DIR}/launch-maestro-kiosk.sh"
chown "${RUN_USER}:${RUN_GROUP}" "${APP_DIR}/launch-maestro-kiosk.sh"

AUTOSTART_DIR="${RUN_HOME}/.config/autostart"
AUTOSTART_FILE="${AUTOSTART_DIR}/yaesu-maestro-kiosk.desktop"
if [[ "${ENABLE_KIOSK}" -eq 1 ]]; then
  sudo -u "${RUN_USER}" mkdir -p "${AUTOSTART_DIR}"
  cat <<EOF >"${AUTOSTART_FILE}"
[Desktop Entry]
Type=Application
Name=Yaesu Maestro 7" Touch Console
Comment=Launch Yaesu SCU-Web Console in 1024x600 Maestro Kiosk Mode
Exec=${APP_DIR}/launch-maestro-kiosk.sh
Terminal=false
X-GNOME-Autostart-enabled=true
EOF
  chown "${RUN_USER}:${RUN_GROUP}" "${AUTOSTART_FILE}"
  echo "    Enabled desktop autostart: ${AUTOSTART_FILE}"
else
  echo "    Launcher saved to ${APP_DIR}/launch-maestro-kiosk.sh"
  echo "    (Re-run with 'sudo bash install.sh --kiosk' to auto-launch Maestro on boot.)"
fi

echo ""
echo "=============================================================================="
echo " Yaesu SCU-Web Console installed and running!"
if [[ "${CADDY_ACTIVE}" -eq 1 ]]; then
  echo " HTTPS URL:     https://${HOST_LOCAL}  (or https://${IP_ADDR:-localhost})"
  echo " Maestro 7\":    https://${HOST_LOCAL}/?mode=maestro"
  echo " Local CA Cert: ${APP_DIR}/data/caddy-root-ca.crt"
else
  echo " HTTP URL:      http://${IP_ADDR:-localhost}:3000"
  echo " Maestro 7\":    http://${IP_ADDR:-localhost}:3000/?mode=maestro"
fi
echo " Kiosk Script:  ${APP_DIR}/launch-maestro-kiosk.sh"
if [[ "${ENABLE_KIOSK}" -eq 1 ]]; then
  echo " Kiosk Boot:    ENABLED (${AUTOSTART_FILE})"
else
  echo " Kiosk Boot:    Optional — run 'sudo bash install.sh --kiosk' to enable"
fi
echo " Service:       sudo systemctl status ${SERVICE_NAME}"
echo " Logs:          sudo journalctl -u ${SERVICE_NAME} -f"
echo " Note:          Log out and back in if running manually so dialout/audio apply."
echo "=============================================================================="
