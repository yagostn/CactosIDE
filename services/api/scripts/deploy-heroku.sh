#!/usr/bin/env bash
# Publica services/api preservando o histórico do repositório Git do app Heroku.
# O push é sempre fast-forward e nunca usa --force. Uso: scripts/deploy-heroku.sh <nome-do-app>
set -euo pipefail

APP="${1:?uso: deploy-heroku.sh <nome-do-app>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

git clone --quiet "https://git.heroku.com/${APP}.git" "$STAGE"
rsync -a --delete \
  --exclude .git \
  --exclude node_modules \
  --exclude data \
  --exclude '*.test.mjs' \
  --exclude scripts \
  --exclude '.env*' \
  "$HERE/" "$STAGE/"
cd "$STAGE"
# package.json de produção: só `dependencies`; sem devDependencies de teste.
node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));delete p.devDependencies;fs.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n')"
npm install --package-lock-only --ignore-scripts >/dev/null
printf 'node_modules\ndata\n.env\n' > .gitignore

git add --all -- ':!*.env' ':!*.env.*' ':!data'
if git diff --cached --quiet; then
  echo "Nenhuma alteração de API para publicar."
  exit 0
fi
git -c user.name="cactos-deploy" -c user.email="deploy@localhost" commit -q -m "deploy: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
git push origin HEAD:main
