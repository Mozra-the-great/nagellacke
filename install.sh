#!/bin/bash
set -e

# ─────────────────────────────────────────────
#  Nagellack Kollektion – Installer (v3)
#  Usage: sudo bash install.sh
# ─────────────────────────────────────────────

INSTALL_DIR="/opt/nagellacke"
SERVICE_NAME="nagellacke-v3"
PORT=3000
REPO_URL="https://github.com/Mozra-the-great/nagellacke"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
info()    { echo -e "${CYAN}[•]${NC} $1"; }
success() { echo -e "${GREEN}[✓]${NC} $1"; }
warn()    { echo -e "${YELLOW}[!]${NC} $1"; }
error()   { echo -e "${RED}[✗]${NC} $1"; exit 1; }

echo ""
echo -e "${CYAN}╔══════════════════════════════════════╗${NC}"
echo -e "${CYAN}║   💅  Nagellack Kollektion v3 Setup   ║${NC}"
echo -e "${CYAN}╚══════════════════════════════════════╝${NC}"
echo ""

# ── Root check ──
if [ "$EUID" -ne 0 ]; then
  error "Bitte als root ausführen: sudo bash install.sh"
fi

# ── 1. System packages ──
info "Paketlisten aktualisieren…"
apt-get update -qq

info "Installiere Abhängigkeiten (git, curl, gnupg, sudo)…"
apt-get install -y -qq git curl ca-certificates gnupg sudo

# ── 2. Node.js 24 ──
# The server and its build need Node 24.11 or later in the 24 line, or 26 and up
# (the build tools refuse 25; same range as "engines" in v3/package.json, keep both
# in step). An install with an older Node, an early 24 included, is upgraded here:
# NodeSource's documented signed-apt-repo
# method instead of curl-pipe-bash verifies the repo's GPG signature and doesn't
# hide setup failures behind a swallowed stderr. Rewriting nodesource.list also
# moves an existing node_20.x/node_22.x source to 24.x, so `apt-get install`
# really upgrades instead of keeping the old major.
NODE_LINE=24
NODE_REQUIRED="24.11 oder neuer (24.x) oder ab 26"
# node_ok <binary>: whether that Node is one of the supported versions.
node_ok() {
  local version major minor
  version=$("$1" --version 2>/dev/null) || return 1
  [[ "$version" =~ ^v([0-9]+)\.([0-9]+)\. ]] || return 1
  major=${BASH_REMATCH[1]}; minor=${BASH_REMATCH[2]}
  (( (major == 24 && minor >= 11) || major >= 26 ))
}
if ! node_ok node; then
  if command -v node &>/dev/null; then
    warn "Gefundene Node.js-Version $(node --version) passt nicht - benötigt wird Node.js ${NODE_REQUIRED}."
  fi
  info "Installiere Node.js ${NODE_LINE}…"
  mkdir -p /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_LINE}.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs
  hash -r
  if ! node_ok node; then
    error "Node.js ${NODE_REQUIRED} erforderlich, aktiv ist aber $(node --version 2>/dev/null || echo 'keine Version') ($(command -v node || echo '-')). Vermutlich liegt eine andere Installation (nvm, /usr/local/bin, Snap) vor dem apt-Paket im PATH, oder ein neueres apt-Paket (Node 25) ist installiert. Entfernen oder aktualisieren, dann install.sh erneut ausführen."
  fi
else
  success "Node.js bereits installiert ($(node --version))"
fi
# The systemd unit starts /usr/bin/node, not whatever is first in root's PATH. It only
# runs the finished build, so here any Node from 24 on is enough.
if [ -x /usr/bin/node ] && [ "$(/usr/bin/node --version | grep -oP '(?<=v)\d+')" -lt "$NODE_LINE" ]; then
  error "/usr/bin/node ist $(/usr/bin/node --version), der Dienst startet aber genau dieses Binary. Node.js ${NODE_LINE}+ muss dort liegen (apt-Paket 'nodejs' aus NodeSource ${NODE_LINE}.x)."
fi

# ── 3. Clone or update repo ──
if [ -d "$INSTALL_DIR/.git" ]; then
  info "Repository aktualisieren…"
  git -C "$INSTALL_DIR" fetch --quiet origin main
  git -C "$INSTALL_DIR" reset --hard --quiet origin/main
else
  info "Repository klonen nach $INSTALL_DIR…"
  git clone --quiet "$REPO_URL" "$INSTALL_DIR"
fi

# ── 4. Install dependencies ──
info "Abhängigkeiten installieren (v3 monorepo)…"
cd "$INSTALL_DIR/v3"
npm install --silent

# ── 5. Build ──
info "Core-Paket bauen…"
npm run build:core --silent

info "Sync-Paket bauen…"
npm run build:sync --silent

info "Server bauen…"
npm run build:server --silent

info "Web-App bauen…"
npm run build:web --silent

# ── 6. Deploy web app to server public/ ──
WEB_DIST="$INSTALL_DIR/v3/apps/web/dist"
SERVER_PUBLIC="$INSTALL_DIR/v3/server/public"
if [ -d "$WEB_DIST" ]; then
  info "Web-App nach public/ kopieren…"
  rm -rf "$SERVER_PUBLIC"
  cp -r "$WEB_DIST" "$SERVER_PUBLIC"
  success "Web-App deployed → $SERVER_PUBLIC"
fi

# ── 7. Data directory ──
mkdir -p "$INSTALL_DIR/v3/server/data"

# ── 7b. Dedicated unprivileged service user ──
# The service only needs to bind port 3000 and read/write its own install
# directory - no reason to run as root (see security issue #71).
if ! id -u nagellacke &>/dev/null; then
  info "Systembenutzer 'nagellacke' anlegen…"
  useradd --system --no-create-home --shell /usr/sbin/nologin nagellacke
fi
chown -R nagellacke:nagellacke "$INSTALL_DIR"

# ── 7c. Scoped journal access for GET /api/logs ──
# Membership in the systemd-journal group would grant read access to the ENTIRE
# system journal (auth logs, kernel, every other unit), not just this service's
# own logs (#110). Instead, allow exactly the one journalctl invocation the app
# makes, via sudo. Each argument is matched literally except the line count,
# which is restricted to digits - sudo wildcards never span argument boundaries,
# so no extra flags can be smuggled in.
info "Journal-Lesezugriff auf '$SERVICE_NAME' beschränken…"
JOURNALCTL_BIN="$(command -v journalctl || echo /usr/bin/journalctl)"
cat > /etc/sudoers.d/nagellacke-logs <<EOF
# Managed by nagellacke install.sh - do not edit by hand.
# Scoped replacement for systemd-journal group membership (#110): this is the
# only privileged command the service is allowed to run.
nagellacke ALL=(root) NOPASSWD: ${JOURNALCTL_BIN} -u ${SERVICE_NAME} -n [0-9]* --no-pager --output=short-iso
EOF
chmod 0440 /etc/sudoers.d/nagellacke-logs
# A malformed sudoers drop-in breaks sudo host-wide, so validate before keeping it.
if visudo -cf /etc/sudoers.d/nagellacke-logs >/dev/null; then
  success "Journal-Zugriff auf '$SERVICE_NAME' begrenzt"
else
  rm -f /etc/sudoers.d/nagellacke-logs
  warn "sudoers-Regel ungültig - entfernt. GET /api/logs bleibt ohne Journal-Zugriff."
fi
# Drop the over-broad group membership from earlier installs.
if id -nG nagellacke 2>/dev/null | tr ' ' '\n' | grep -qx systemd-journal; then
  info "Alte systemd-journal-Gruppenmitgliedschaft entfernen…"
  gpasswd -d nagellacke systemd-journal >/dev/null
fi

# ── 8. Stop old v2 service if running ──
if systemctl is-active --quiet nagellacke.service 2>/dev/null; then
  info "Alten v2-Service stoppen…"
  systemctl stop nagellacke
  systemctl disable nagellacke
  success "v2-Service gestoppt"
fi

# ── 9. Systemd service ──
info "Systemd-Service einrichten ($SERVICE_NAME)…"
cat > /etc/systemd/system/${SERVICE_NAME}.service <<EOF
[Unit]
Description=Nagellack Kollektion v3
After=network.target

[Service]
Type=simple
User=nagellacke
Group=nagellacke
WorkingDirectory=${INSTALL_DIR}/v3/server
ExecStart=/usr/bin/node dist/index.js
Restart=always
RestartSec=5
Environment=PORT=${PORT}
Environment=SERVICE_NAME=${SERVICE_NAME}
Environment=NODE_ENV=production
# IMPORTANT: Replace the placeholder below with the actual domain of this server.
# Example: Environment=ALLOWED_ORIGIN=https://nails.example.com
Environment=ALLOWED_ORIGIN=https://your-domain.example
# Daten: ${INSTALL_DIR}/v3/server/data/

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --quiet "$SERVICE_NAME"
systemctl restart "$SERVICE_NAME"

# ── 10. Done ──
sleep 1
if systemctl is-active --quiet "$SERVICE_NAME"; then
  IP=$(hostname -I | awk '{print $1}')
  echo ""
  echo -e "${GREEN}╔══════════════════════════════════════╗${NC}"
  echo -e "${GREEN}║   ✓  Installation abgeschlossen!      ║${NC}"
  echo -e "${GREEN}╚══════════════════════════════════════╝${NC}"
  echo ""
  echo -e "  🌐  Erreichbar unter:  ${CYAN}http://${IP}:${PORT}${NC}"
  echo -e "  💾  Daten gespeichert: ${CYAN}${INSTALL_DIR}/v3/server/data/${NC}"
  echo -e "  👤  Das erste registrierte Konto wird Admin."
  echo -e "  🔑  API-Schlüssel (nur bei Bedarf): ${CYAN}sudo cat ${INSTALL_DIR}/v3/server/data/.api_key${NC}"
  echo ""
  echo -e "  Nützliche Befehle:"
  echo -e "  ${YELLOW}systemctl status ${SERVICE_NAME}${NC}    – Status anzeigen"
  echo -e "  ${YELLOW}systemctl restart ${SERVICE_NAME}${NC}   – Neu starten"
  echo -e "  ${YELLOW}journalctl -u ${SERVICE_NAME} -f${NC}    – Logs ansehen"
  echo -e "  ${YELLOW}sudo bash install.sh${NC}               – Update einspielen"
  echo ""
else
  error "Service konnte nicht gestartet werden. Logs: journalctl -u $SERVICE_NAME"
fi
