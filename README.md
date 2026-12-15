# Sala de Reunião Multi-IA com Memória Compartilhada

Plataforma local de reuniões por voz e texto entre **você**, **Gemini Estratégico** (comercial) e **Gemini Técnico** (contrapontos), com memória compartilhada no PostgreSQL + `pgvector` e espelho local da estrutura do Google Drive.

## Como subir localmente (Docker Compose)

```powershell
docker compose up -d --build
```

- **Interface da Sala (Dark Mode):** `http://localhost:5173`
- **Backend REST + WebSocket:** `http://localhost:4000` (`ws://localhost:4000/ws`)
- **PostgreSQL + pgvector:** `localhost:5433` (isolado de outros bancos locais)
- **Login inicial local:** `admin@local.dev` / `<defina-no-env>` *(altere em `.env` antes de migrar para VPS)*

## Credenciais necessárias (`.env`)

- **`GEMINI_API_KEY`** — obtida no Google AI Studio (`aistudio.google.com`).
- **Opcional:** `N8N_MINUTES_WEBHOOK_URL` para enviar atas aprovadas ao seu n8n local (`http://host.docker.internal:5678/...`).

> Após editar o `.env`, aplique com `docker compose up -d backend`.

## Modos de Reunião
- **Voz nativa (padrão):** streaming PCM16 em duas sessões da Gemini Live API, com vozes distintas e controle de turnos no backend.
- **Voz híbrida:** reconhecimento e síntese de voz pelo navegador, com respostas geradas pelo modelo de texto Gemini.
- **Texto:** reuniões por chat, com o mesmo controlador de turnos, debates e atas.

## GPT Arquiteto com o plano ChatGPT

Para usar o **GPT Arquiteto** em uma reunião local, clique em **Continuar com ChatGPT**, autorize o uso do seu plano e marque **GPT Arquiteto (plano ChatGPT)** antes de iniciar. Use **Voz Híbrida** para ouvir as respostas do navegador ou **Apenas Texto**. Diga ou escreva “Arquiteto, revise esta proposta”. A sala envia ao GPT trechos da transcrição e da memória do projeto, usando a cota do plano. O uso do Gemini segue as condições da sua conta Google. A conexão do ChatGPT precisa ser refeita após reiniciar o backend.

## Testes automatizados

```powershell
docker compose exec backend npm test
```

## Arquitetura, Custos e Migração para VPS
Consulte [docs/ARQUITETURA_E_CUSTOS.md](docs/ARQUITETURA_E_CUSTOS.md). Para migrar para uma VPS (Linux + Docker), copie o diretório, configure `.env` com senhas fortes e `JWT_SECRET` aleatório, e exponha as portas atrás de Caddy/Nginx com HTTPS.


## Snapshot seguro
Copie .env.example para .env e preencha POSTGRES_PASSWORD, DATABASE_URL (host postgres, porta 5432 dentro do Compose), JWT_SECRET (24+ caracteres) e APP_ADMIN_PASSWORD (12+). Não há contas conectadas nem dados históricos neste snapshot. As portas de teste são locais; nenhuma integração externa foi chamada.
