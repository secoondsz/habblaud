# syntax=docker/dockerfile:1
#
# Escritório no Railway (fork secoondsz): o servidor do Habblaud E os agentes (Claude Code) rodam no mesmo container.
# Diferente do Dockerfile da raiz (que só mostra sessões de um Claude Code de fora), aqui o container é o "PC":
#   - Claude Code instalado; cada sala abre o agente num terminal (node-pty);
#   - navegador sem janela (Chromium + Playwright MCP) para os agentes lerem sites;
#   - git para clonar as salas do GitHub e fazer o backup a cada 3 minutos.
# Tudo que precisa durar fica no volume montado em /data (login do Claude, salas, conversas).
# Configuração e primeiro acesso: deploy/railway/LEIA-ME.md.

# ---------------------------------------------------------------------------------------------
# Estágio 1: compila o escritório (cliente + servidor) e o node-pty (terminal dos agentes).
# ---------------------------------------------------------------------------------------------
FROM node:24-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# ---------------------------------------------------------------------------------------------
# Estágio 2: o que roda.
# ---------------------------------------------------------------------------------------------
FROM node:24-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      git ca-certificates curl tini gosu procps less \
      chromium fonts-liberation fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*

# Tailscale (só para a ponte do PC: o Tiago usar o AdsPower do PC do Davi). Roda em modo "userspace" no container.
RUN curl -fsSL https://pkgs.tailscale.com/stable/debian/bookworm.noarmor.gpg -o /usr/share/keyrings/tailscale-archive-keyring.gpg \
 && curl -fsSL https://pkgs.tailscale.com/stable/debian/bookworm.tailscale-keyring.list -o /etc/apt/sources.list.d/tailscale.list \
 && apt-get update && apt-get install -y --no-install-recommends tailscale \
 && rm -rf /var/lib/apt/lists/*

# Claude Code e o navegador dos agentes (Playwright MCP). Versões novas: é só fazer um deploy novo.
RUN npm install -g --no-audit --no-fund @anthropic-ai/claude-code @playwright/mcp \
 && npm cache clean --force

# Usuário sem privilégios (o Claude Code e o Chromium não devem rodar como root).
RUN useradd -m -u 1001 -s /bin/bash escritorio

ENV NODE_ENV=production \
    TZ=America/Sao_Paulo \
    DISABLE_AUTOUPDATER=1 \
    HABBLAUD_DATA_DIR=/data/habblaud

WORKDIR /app
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY deploy/railway ./deploy/railway
# O mod do Habblaud (plugins do Claude Code) é instalado desta pasta pelo iniciar.sh.
COPY .claude-plugin ./.claude-plugin
COPY mod ./mod

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["bash", "/app/deploy/railway/iniciar.sh"]
