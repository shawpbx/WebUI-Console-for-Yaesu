#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Yaesu SCU-Web Console — Raspberry Pi 4 (Debian / Raspberry Pi OS 64-bit) Installer
# Supports: Yaesu FT-710 & Yaesu FTX-1 (CP210x Dual UART + USB Audio CODEC)
# ==============================================================================

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_NAME="yaesu-webui"
RUN_USER="${SUDO_USER:-$USER}"
NODE_MAJOR="22"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Please run this installer with sudo:"
  echo "  sudo bash install.sh"
  exit 1
fi

echo "==> [1/7] Installing system packages (ALSA, Opus, build tools, udev)..."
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
  udev

echo "==> [2/7] Checking Node.js ${NODE_MAJOR}.x LTS..."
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

echo "==> [3/7] Configuring dialout and audio group permissions for user '${RUN_USER}'..."
usermod -aG dialout,audio "${RUN_USER}"

echo "==> [4/7] Installing udev rule for Silicon Labs CP210x Dual UART bridges..."
cat <<'EOF' >/etc/udev/rules.d/99-yaesu-cp210x.rules
# Silicon Labs CP2105 / CP210x Dual UART Bridge & internal USB Hub/Audio used in Yaesu FT-710 & FTX-1
SUBSYSTEM=="tty", ATTRS{idVendor}=="10c4", ATTRS{idProduct}=="ea70", MODE="0660", GROUP="dialout", ENV{ID_MM_DEVICE_IGNORE}="1"
SUBSYSTEM=="tty", ATTRS{idVendor}=="10c4", ATTRS{idProduct}=="ea60", MODE="0660", GROUP="dialout", ENV{ID_MM_DEVICE_IGNORE}="1"
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="10c4", ATTR{idProduct}=="ea70", ATTR{power/control}="on"
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="05e3", ATTR{idProduct}=="0610", ATTR{power/control}="on"
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="0d8c", ATTR{idProduct}=="0016", ATTR{power/control}="on"
EOF
udevadm control --reload-rules
udevadm trigger

echo "==> [5/7] Installing npm dependencies and building production frontend..."
RUN_GROUP="$(id -gn "${RUN_USER}")"
RUN_HOME="$(getent passwd "${RUN_USER}" | cut -d: -f6)"
chown -R "${RUN_USER}:${RUN_GROUP}" "${APP_DIR}"
if [[ -d "${RUN_HOME}/.npm" ]]; then
  chown -R "${RUN_USER}:${RUN_GROUP}" "${RUN_HOME}/.npm"
fi
cd "${APP_DIR}"
sudo -H -u "${RUN_USER}" npm install --include=dev
sudo -H -u "${RUN_USER}" npm run build

echo "==> [6/7] Preparing .env configuration..."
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
  chown "${RUN_USER}:${RUN_USER}" "${APP_DIR}/.env"
  chmod 600 "${APP_DIR}/.env"
  echo "    Created ${APP_DIR}/.env with generated SESSION_SECRET."
else
  echo "    Existing .env detected — preserving current settings."
fi

echo "==> [7/7] Creating and enabling systemd service (${SERVICE_NAME}.service)..."
NODE_BIN="$(command -v node)"
cat <<EOF >/etc/systemd/system/${SERVICE_NAME}.service
[Unit]
Description=Yaesu SCU-Web Console (FT-710 & FTX-1 Remote CAT + Audio Server)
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

IP_ADDR="$(hostname -I | awk '{print $1}')"
echo ""
echo "=============================================================================="
echo " Yaesu SCU-Web Console installed and running!"
echo " URL:     http://${IP_ADDR:-localhost}:3000"
echo " Service: sudo systemctl status ${SERVICE_NAME}"
echo " Logs:    sudo journalctl -u ${SERVICE_NAME} -f"
echo " Note:    Log out and back in if running manually so dialout/audio apply."
echo "=============================================================================="
