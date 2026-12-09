#!/usr/bin/env bash
# Início do escritório no Railway. Roda duas vezes: primeiro como root (prepara o volume /data e passa a ser do usuário
# "escritorio"), depois como "escritorio" (GitHub, salas, login, navegador e o servidor).
#
# Variáveis do Railway (Settings > Variables):
#   ESCRITORIO_USUARIO, ESCRITORIO_SENHA   login da página (obrigatórias)
#   GITHUB_TOKEN                           token do GitHub com acesso ao repositório das salas (obrigatória)
#   ESCRITORIO_REPO                        dono/repositório das salas (padrão: secoondsz/escritorio-agentes)
#   LOJAS_JSON                             conteúdo do arquivo das lojas Shopify (o mesmo do "Configurar lojas.vbs")
#   ADSPOWER_PONTE, ADSPOWER_TOKEN         a ponte do PC para o AdsPower (deploy/railway/LEIA-ME.md)
#   TS_AUTHKEY                             chave do Tailscale (só para a ponte do PC)
set -euo pipefail

DADOS=${ESCRITORIO_DADOS:-/data}
APP=$(cd "$(dirname "$0")/../.." && pwd)
CASA=$DADOS/casa
SALAS=$DADOS/escritorio
REPO=${ESCRITORIO_REPO:-secoondsz/escritorio-agentes}

# ---------------------------------------------------------------- 1. root: volume e privilégios
if [ "$(id -u)" = 0 ] && [ -z "${ESCRITORIO_TESTE:-}" ]; then
  if ! mountpoint -q "$DADOS" 2>/dev/null; then
    echo "AVISO: /data não é um volume. Crie um volume no Railway montado em /data, senão tudo some a cada deploy." >&2
  fi
  mkdir -p "$CASA" "$SALAS" "$DADOS/habblaud"
  chown -R escritorio:escritorio "$DADOS"
  # Tailscale só para a ponte do PC (opcional).
  if [ -n "${TS_AUTHKEY:-}" ] && command -v tailscaled >/dev/null 2>&1; then
    mkdir -p "$DADOS/tailscale"
    tailscaled --tun=userspace-networking --socks5-server=127.0.0.1:1055 --statedir="$DADOS/tailscale" >/dev/null 2>&1 &
    sleep 2
    tailscale up --authkey="$TS_AUTHKEY" --hostname=escritorio-railway --accept-dns=false >/dev/null 2>&1 \
      || echo "AVISO: o Tailscale não entrou (confira o TS_AUTHKEY)." >&2
  fi
  exec gosu escritorio env HOME="$CASA" bash "$APP/deploy/railway/iniciar.sh"
fi

# ---------------------------------------------------------------- 2. escritorio: tudo o mais
export HOME=$CASA
mkdir -p "$CASA" "$SALAS" "$DADOS/habblaud"
export PATH="$HOME/.local/bin:$PATH:/usr/local/bin:/usr/bin:/bin"
# Pasta das conversas do Claude Code: o escritório procura aqui (existe antes do primeiro login).
mkdir -p "$HOME/.claude/projects"
cd "$APP"

falta=()
[ -n "${ESCRITORIO_USUARIO:-}" ] || falta+=(ESCRITORIO_USUARIO)
[ -n "${ESCRITORIO_SENHA:-}" ] || falta+=(ESCRITORIO_SENHA)
[ -n "${GITHUB_TOKEN:-}" ] || falta+=(GITHUB_TOKEN)
if [ ${#falta[@]} -gt 0 ]; then
  echo "Faltam variáveis no Railway: ${falta[*]} (deploy/railway/LEIA-ME.md)." >&2
  exit 1
fi

# GitHub: o token fica no arquivo de credenciais (nunca na URL, que aparece em mensagens de erro).
git config --global user.name "Escritório (Railway)"
git config --global user.email escritorio@users.noreply.github.com
git config --global pull.rebase true
git config --global rebase.autoStash true
git config --global credential.helper store
umask 077
printf 'https://x-access-token:%s@github.com\n' "$GITHUB_TOKEN" > "$HOME/.git-credentials"
umask 022
URL=${ESCRITORIO_REPO_URL:-https://github.com/$REPO.git}

# Salas: clona na primeira vez; depois, traz o que mudou no GitHub (o backup do escritório sobe a cada 3 min).
if [ ! -d "$SALAS/.git" ]; then
  if [ -z "$(ls -A "$SALAS" 2>/dev/null)" ]; then
    git clone "$URL" "$SALAS" || echo "AVISO: não consegui clonar $REPO (confira o GITHUB_TOKEN). O escritório começa vazio." >&2
  fi
else
  git -C "$SALAS" pull --rebase --autostash origin main || echo "AVISO: não consegui atualizar as salas do GitHub; sigo com o que está no volume." >&2
fi

# Lojas Shopify (o mesmo arquivo que o "Configurar lojas.vbs" cria no PC).
if [ -n "${LOJAS_JSON:-}" ]; then
  mkdir -p "$HOME/.habblaud"
  umask 077
  printf '%s' "$LOJAS_JSON" > "$HOME/.habblaud/lojas.json"
  umask 022
fi

# Ponte do PC para o AdsPower (opcional): o adspower-mcp.js da sala Tráfego Meta lê isto.
if [ -n "${ADSPOWER_PONTE:-}" ]; then
  mkdir -p "$HOME/.habblaud"
  umask 077
  printf '{"ponte":"%s","token":"%s","socks":"%s"}' "$ADSPOWER_PONTE" "${ADSPOWER_TOKEN:-}" "${TS_AUTHKEY:+127.0.0.1:1055}" > "$HOME/.habblaud/adspower-ponte.json"
  umask 022
fi

# Navegador dos agentes: Chromium sem janela, com o perfil guardado no volume. Registra uma vez (escopo do usuário).
mkdir -p "$HOME/.claude"
if ! grep -q '"navegador"' "$HOME/.claude.json" 2>/dev/null; then
  claude mcp add -s user navegador -- playwright-mcp --browser chromium --executable-path /usr/bin/chromium \
    --headless --no-sandbox --user-data-dir "$HOME/.navegador" >/dev/null 2>&1 \
    || echo "AVISO: não consegui registrar o navegador dos agentes." >&2
fi
# Permissões do navegador para todos os agentes (as regras de cada sala valem por cima): ler e clicar sozinho;
# digitar, enviar arquivo e rodar script na página pedem aprovação.
if [ ! -f "$HOME/.claude/settings.json" ]; then
  cp "$APP/deploy/railway/claude-settings.json" "$HOME/.claude/settings.json"
fi

# Mod do Habblaud no Claude Code (uso do plano, aprovar pedidos e mandar mensagens pelo escritório): o mesmo
# que o "npm run mod:install" faz no PC, pelo CLI do próprio Claude Code. Na primeira vez instala; depois, só relê.
if claude plugin marketplace list 2>/dev/null | grep -q habblaud; then
  claude plugin marketplace update habblaud >/dev/null 2>&1 || true
  for p in habblaud habblaud-permissoes habblaud-mensagens; do claude plugin update "$p@habblaud" --scope user >/dev/null 2>&1 || true; done
else
  claude plugin marketplace add "$APP" >/dev/null 2>&1 || echo "AVISO: não consegui adicionar o mod do Habblaud." >&2
  for p in habblaud habblaud-permissoes habblaud-mensagens; do
    claude plugin install "$p@habblaud" --scope user >/dev/null 2>&1 || echo "AVISO: não consegui instalar o plugin $p." >&2
  done
fi

# Senha da página: guarda só o hash (scrypt), calculado aqui a partir da variável.
HASH=$(node "$APP/deploy/railway/senha.mjs")

export HABBLAUD_SALAS="$SALAS"
export HABBLAUD_PTY=1
export HABBLAUD_CODEX=0
export HABBLAUD_UPDATE_CHECK=0
export HABBLAUD_WORLD=0
export HABBLAUD_BACKUP_REPO="$URL"
export HABBLAUD_REMOTE_USER="$ESCRITORIO_USUARIO"
export HABBLAUD_REMOTE_PASSWORD_HASH="$HASH"
export HABBLAUD_REMOTE_HOST=0.0.0.0
export HABBLAUD_REMOTE_PORT="${PORT:-8080}"
export HABBLAUD_REMOTE_INSECURE_HTTP=1
export HABBLAUD_REMOTE_BEHIND_HTTPS=1
export HABBLAUD_REMOTE_ALLOW=permissions,messages,terminal,spawn,pty
export HABBLAUD_ALLOWED_HOSTS="${RAILWAY_PUBLIC_DOMAIN:-}"
unset ESCRITORIO_SENHA GITHUB_TOKEN TS_AUTHKEY LOJAS_JSON ADSPOWER_TOKEN

echo "Escritório subindo em https://${RAILWAY_PUBLIC_DOMAIN:-<domínio do Railway>} (porta ${HABBLAUD_REMOTE_PORT})."
exec node dist/server/index.js
