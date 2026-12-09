# Escritório no Railway

O escritório (página + agentes do Claude Code) roda num container no Railway, ligado 24 horas, com login.
As salas vêm do repositório das salas no GitHub e voltam para ele a cada 3 minutos (o mesmo backup do PC).

## Configurar (uma vez)

1. **Novo projeto** no Railway → *Deploy from GitHub repo* → `secoondsz/habblaud`. O `railway.json` da raiz já
   manda usar `deploy/railway/Dockerfile`.
2. **Volume**: no serviço, *Settings → Volumes → New Volume*, montado em **`/data`** (sem isso, tudo some a cada
   deploy: login do Claude, conversas, salas).
3. **Variáveis** (*Variables*):
   | Variável | O que é |
   | --- | --- |
   | `ESCRITORIO_USUARIO` | usuário do login da página |
   | `ESCRITORIO_SENHA` | senha do login (8 caracteres ou mais) |
   | `GITHUB_TOKEN` | token do GitHub (fine-grained) com **Contents: Read and write** no repositório das salas |
   | `ESCRITORIO_REPO` | opcional; padrão `secoondsz/escritorio-agentes` |
   | `LOJAS_JSON` | opcional; o conteúdo do arquivo das lojas Shopify (o mesmo do "Configurar lojas.vbs") |
   | `TS_AUTHKEY` | opcional; chave do Tailscale, para a ponte do PC (abaixo) |
   | `ADSPOWER_PONTE`, `ADSPOWER_TOKEN` | opcional; endereço e código da ponte do PC (o "Ponte do PC.vbs" mostra) |
4. **Domínio**: *Settings → Networking → Generate Domain*. A página fica em `https://<nome>.up.railway.app`.
5. **Login do Claude** (uma vez): entre na página, abra uma sala e clique em **Conversar**. O Claude Code pede o
   login: escolha a conta do Claude, abra o link que ele mostra, autorize e cole o código de volta. Fica salvo no
   volume.

## Ponte do PC (AdsPower)

O AdsPower só roda no PC. Para o Tiago (Tráfego Meta) usá-lo, o PC precisa estar **ligado**, com o **Tailscale**
e o **AdsPower** abertos, e a ponte ligada (clique duplo em `Ponte do PC.vbs`, na pasta escritorio). Com o PC
desligado, o Tiago avisa que não alcança o AdsPower e o resto do escritório segue normal.

## Antes de ligar

Feche o escritório do PC (`Fechar Escritorio.vbs`) e não abra de novo: dois escritórios mexendo nas mesmas salas
se atropelam no GitHub.
