#!/usr/bin/env bash
# Publica services/api num app Heroku SEM mexer no histórico do repositório do projeto:
# monta uma cópia limpa (sem node_modules/dados/testes) num diretório temporário, cria um repositório
# git descartável ali e envia essa cópia ao Heroku. Uso: scripts/deploy-heroku.sh <nome-do-app>
set -euo pipefail

APP="${1:?uso: deploy-heroku.sh <nome-do-app>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

rsync -a --exclude node_modules --exclude data --exclude '*.test.mjs' --exclude scripts --exclude '.env*' "$HERE/" "$STAGE/"
cd "$STAGE"
# package.json de produção: só `dependencies`; sem devDependencies de teste.
node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));delete p.devDependencies;fs.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n')"
npm install --package-lock-only --ignore-scripts >/dev/null
printf 'node_modules\ndata\n.env\n' > .gitignore

git init -q -b main
git add -A
git -c user.name="cactos-deploy" -c user.email="deploy@localhost" commit -q -m "deploy $(date -u +%Y-%m-%dT%H:%M:%SZ)"
git push --force "https://git.heroku.com/${APP}.git" main:main
