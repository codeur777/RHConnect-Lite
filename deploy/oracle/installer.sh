#!/usr/bin/env bash
# RHConnect Lite — installation / configuration sur Oracle Always Free (Ubuntu 24.04 ARM).
#
# Usage :
#   sudo bash deploy/oracle/installer.sh pointage.203.0.113.10.sslip.io /srv/rhconnect
#
# Le script est idempotent : il installe les paquets, crée l'utilisateur de service,
# génère /etc/caddy/Caddyfile et l'unité systemd, ouvre le pare-feu et programme
# la sauvegarde quotidienne de server/data/registre.db.
# Il ne copie AUCUN secret : le JSON du compte de service Google reste à déposer
# manuellement dans server/data/comptes-service/ (voir deploy/ORACLE.md).

set -Eeuo pipefail

DOMAIN="${1:-}"
APP_DIR="${2:-/srv/rhconnect}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

log() { printf '\n[RHConnect] %s\n' "$*"; }
die() { printf '\n[RHConnect] ERREUR : %s\n' "$*" >&2; exit 1; }

[[ -n "$DOMAIN" ]] || die "Usage : sudo bash installer.sh <fqdn> [/srv/rhconnect]"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || die "Domaine invalide : $DOMAIN (utiliser un FQDN, pas une URL)"
[[ "$APP_DIR" == /* ]] || die "ORACLE_APP_DIR doit être un chemin absolu"
[[ "$APP_DIR" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "ORACLE_APP_DIR ne doit contenir ni espace ni caractère spécial"
[[ "$EUID" -eq 0 ]] || die "Ce script doit être lancé avec sudo / en root"

APP_DIR="${APP_DIR%/}"
for modele in Caddyfile rhconnect-api.service; do
    [[ -f "$SCRIPT_DIR/$modele" ]] || die "Modèle introuvable : $SCRIPT_DIR/$modele"
done

export DEBIAN_FRONTEND=noninteractive

log "1/7 — Paquets de base"
apt-get update
apt-get install -y --no-install-recommends \
    ca-certificates curl gnupg debian-keyring debian-archive-keyring \
    apt-transport-https sqlite3 ufw

log "2/7 — Node.js 22+"
node_major=0
if command -v node >/dev/null 2>&1; then
    node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || printf '0')"
fi
if (( node_major < 22 )); then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
    node_major="$(node -p 'process.versions.node.split(".")[0]')"
fi
(( node_major >= 22 )) || die "Node.js 22+ requis, version détectée : $node_major"
printf 'Node.js : %s | npm : %s\n' "$(node -v)" "$(npm -v)"

log "3/7 — Caddy ≥ 2.7 (dépôt officiel Cloudsmith ; apt noble fournit 2.6)"
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor > /usr/share/keyrings/caddy-stable-archive-keyring.gpg
chmod 0644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
chmod 0644 /etc/apt/sources.list.d/caddy-stable.list
apt-get update
apt-get install -y caddy

caddy_version="$(caddy version | awk '{print $1}' | sed 's/^v//')"
caddy_major="${caddy_version%%.*}"
caddy_rest="${caddy_version#*.}"
caddy_minor="${caddy_rest%%.*}"
[[ -n "$caddy_minor" ]] || caddy_minor=0
if (( caddy_major < 2 || ( caddy_major == 2 && caddy_minor < 7 ) )); then
    die "Caddy ≥ 2.7 requis, version détectée : $caddy_version"
fi
printf 'Caddy : %s\n' "$caddy_version"

log "4/7 — Utilisateur et dossiers"
id -u rhconnect >/dev/null 2>&1 \
    || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin rhconnect
install -d -m 0750 -o rhconnect -g rhconnect "$APP_DIR"
install -d -m 0755 -o rhconnect -g rhconnect "$APP_DIR/dist"
install -d -m 0700 -o rhconnect -g rhconnect "$APP_DIR/server/data"
install -d -m 0700 -o rhconnect -g rhconnect "$APP_DIR/server/data/comptes-service"
install -d -m 0750 -o rhconnect -g rhconnect "$APP_DIR/.npm-cache"

# Le code applicatif est déjà présent (workflow ou copie manuelle) : on prend
# la propriété des fichiers, jamais du contenu secret éventuellement déposé.
chown -R rhconnect:rhconnect "$APP_DIR"
chmod 0700 "$APP_DIR/server/data"

log "5/7 — Dépendances d'exécution (npm ci, sans les outils de build)"
if [[ -f "$APP_DIR/package-lock.json" ]]; then
    (cd "$APP_DIR" && runuser -u rhconnect -- env \
        npm_config_cache="$APP_DIR/.npm-cache" \
        npm ci --omit=dev --no-audit --no-fund)
else
    printf 'package-lock.json absent : dépendances non installées.\n' >&2
fi

log "6/7 — Caddy, API systemd et pare-feu"
sed -e "s|pointage\.exemple\.fr|${DOMAIN}|g" \
    -e "s|/srv/rhconnect|${APP_DIR}|g" \
    "$SCRIPT_DIR/Caddyfile" > /etc/caddy/Caddyfile
chmod 0644 /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

sed -e "s|/usr/bin/node|$(command -v node)|g" \
    -e "s|/srv/rhconnect|${APP_DIR}|g" \
    "$SCRIPT_DIR/rhconnect-api.service" > /etc/systemd/system/rhconnect-api.service
chmod 0644 /etc/systemd/system/rhconnect-api.service

ufw allow OpenSSH >/dev/null
ufw allow 80/tcp comment 'Caddy HTTP-01' >/dev/null
ufw allow 443/tcp comment 'RHConnect HTTPS' >/dev/null
ufw --force enable >/dev/null

log "7/7 — Sauvegarde quotidienne de registre.db"
cat > /usr/local/sbin/rhconnect-backup <<'BACKUP'
#!/usr/bin/env bash
# Sauvegarde cohérente de SQLite (WAL inclus) + des clés des comptes de service.
set -Eeuo pipefail
APP_DIR=/srv/rhconnect
SRC="$APP_DIR/server/data"
DEST=/var/backups/rhconnect
JOUR="$(date +%F)"

install -d -m 0700 "$DEST"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [[ -f "$SRC/registre.db" ]]; then
    sqlite3 "$SRC/registre.db" ".backup '$TMP/registre.db'"
    if [[ -f "$SRC/google-service-account.json" ]]; then
        install -m 0600 "$SRC/google-service-account.json" "$TMP/google-service-account.json"
    fi
    if [[ -d "$SRC/comptes-service" ]]; then
        cp -a "$SRC/comptes-service" "$TMP/comptes-service"
        chmod 0700 "$TMP/comptes-service"
        chmod 0600 "$TMP"/comptes-service/*.json 2>/dev/null || true
    fi
    tar -czf "$DEST/rhconnect-$JOUR.tar.gz" -C "$TMP" .
    chmod 0600 "$DEST/rhconnect-$JOUR.tar.gz"
fi

find "$DEST" -maxdepth 1 -type f -name 'rhconnect-*.tar.gz' -mtime +14 -delete
BACKUP
sed -i "s|/srv/rhconnect|${APP_DIR}|g" /usr/local/sbin/rhconnect-backup
chmod 0750 /usr/local/sbin/rhconnect-backup

cat > /etc/systemd/system/rhconnect-backup.service <<'SERVICE'
[Unit]
Description=Sauvegarde RHConnect Lite (registre.db + clés Google)

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/rhconnect-backup
SERVICE

cat > /etc/systemd/system/rhconnect-backup.timer <<'TIMER'
[Unit]
Description=Sauvegarde quotidienne RHConnect Lite

[Timer]
OnCalendar=daily
Persistent=true
RandomizedDelaySec=3600

[Install]
WantedBy=timers.target
TIMER

systemctl daemon-reload
systemctl enable --now rhconnect-api
systemctl enable --now caddy
systemctl restart caddy
systemctl enable --now rhconnect-backup.timer

log "Terminé"
printf 'URL publique      : https://%s\n' "$DOMAIN"
printf 'API locale        : curl -fsS http://127.0.0.1:8787/api/config/public\n'
printf 'Secrets à déposer : %s/server/data/comptes-service/*.json (0600, rhconnect:rhconnect)\n' "$APP_DIR"
printf 'Sauvegardes       : /var/backups/rhconnect (quotidien, rétention 14 jours)\n'
