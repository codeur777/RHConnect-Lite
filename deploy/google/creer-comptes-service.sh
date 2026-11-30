#!/usr/bin/env bash
#
# RHConnect Lite — création d'un compte de service Google par client.
#
# À exécuter sur une machine disposant de gcloud connecté, avec les rôles
# « Service Account Admin » et « Service Account Key Admin » sur le projet.
# Le script est idempotent : il ne recrée ni un compte existant, ni une clé déjà
# présente. Aucune clé n'est versionnée ni envoyée au navigateur.
#
# Usage :
#   PROJECT_ID=noted-tempo-466021-j0 PREFIXE=rhcl \
#     ./deploy/google/creer-comptes-service.sh 100
#
#   ./deploy/google/creer-comptes-service.sh 100 /chemin/de/sortie
#
# Résultat : 100 clés JSON dans server/data/comptes-service/ (chmod 600),
# une par client. Chaque client partagera son classeur avec l'e-mail que le
# Wizard affichera automatiquement pour SON classeur.

set -euo pipefail

NOMBRE="${1:-}"
SORTIE="${2:-server/data/comptes-service}"
PROJECT_ID="${PROJECT_ID:-}"
PREFIXE="${PREFIXE:-rhcl}"

if [[ -z "$NOMBRE" || -z "$PROJECT_ID" ]]; then
  echo "Usage : PROJECT_ID=<projet> PREFIXE=<prefixe> $0 <nombre> [dossier_sortie]" >&2
  exit 2
fi
if ! [[ "$NOMBRE" =~ ^[0-9]+$ ]] || [[ "$NOMBRE" -lt 1 ]]; then
  echo "Le nombre de comptes doit être un entier positif." >&2
  exit 2
fi
if ! command -v gcloud >/dev/null 2>&1; then
  echo "gcloud est introuvable : installer le Google Cloud SDK." >&2
  exit 2
fi

mkdir -p "$SORTIE"
chmod 700 "$SORTIE"

echo "Project : $PROJECT_ID"
echo "Comptes : $NOMBRE"
echo "Clés     : $SORTIE"
echo

for i in $(seq -w 1 "$NOMBRE"); do
  IDENTIFIANT="${PREFIXE}-${i}"
  EMAIL="${IDENTIFIANT}@${PROJECT_ID}.iam.gserviceaccount.com"
  CLE="${SORTIE}/${IDENTIFIANT}.json"

  if gcloud iam service-accounts describe "$EMAIL" --project "$PROJECT_ID" >/dev/null 2>&1; then
    echo "[$(date +%H:%M:%S)] compte existant : $EMAIL"
  else
    gcloud iam service-accounts create "$IDENTIFIANT" \
      --project "$PROJECT_ID" \
      --display-name "RHConnect Lite — client ${i}"
    echo "[$(date +%H:%M:%S)] compte créé     : $EMAIL"
  fi

  if [[ -f "$CLE" ]]; then
    echo "[$(date +%H:%M:%S)] clé existante   : $CLE"
  else
    gcloud iam service-accounts keys create "$CLE" \
      --project "$PROJECT_ID" \
      --iam-account "$EMAIL"
    chmod 600 "$CLE"
    echo "[$(date +%H:%M:%S)] clé générée     : $CLE"
  fi
done

echo
echo "Terminé. Copier les clés sur la VM Oracle :"
echo "  scp -r ${SORTIE}/*.json ubuntu@<VM>:/srv/rhconnect/server/data/comptes-service/"
echo "  ssh ubuntu@<VM> 'sudo chmod 600 /srv/rhconnect/server/data/comptes-service/*.json \\
    && sudo chown -R www-data:www-data /srv/rhconnect/server/data/comptes-service \\
    && sudo systemctl restart rhconnect-api'"
echo
echo "Attention : le quota Google par défaut est de 100 comptes de service par projet."
echo "Pour 100 clients, demander une augmentation si le projet est déjà utilisé."
