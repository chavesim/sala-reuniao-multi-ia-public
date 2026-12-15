-- Sala de Reunião Multi-IA com Memória Compartilhada
-- PostgreSQL 16 + pgvector schema (Fonte única estruturada da aplicação)

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Usuários (autenticação local / VPS)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Projetos (isolamento estrito de dados entre projetos)
CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- active | proposal | archived
  description TEXT NOT NULL DEFAULT '',
  drive_folder_path TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Memória Compartilhada Persistente (versionada, auditável, com aprovação)
CREATE TABLE IF NOT EXISTS memory_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID REFERENCES projects(id) ON DELETE CASCADE, -- NULL = Contexto Geral / Preferências Globais
  category TEXT NOT NULL, -- contexto_geral | preferencias_regras | arquitetura | regras_comerciais | decisoes | problemas_solucoes | custos | prompts | documentacao | conhecimento
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  fact_type TEXT NOT NULL DEFAULT 'fact', -- fact | suggestion | approved_decision
  author TEXT NOT NULL DEFAULT 'user', -- user | chatgpt | gemini | system
  source TEXT NOT NULL DEFAULT 'manual', -- manual | meeting | google_drive | n8n
  approval_status TEXT NOT NULL DEFAULT 'approved', -- temporary | pending_approval | approved | rejected | superseded
  version INTEGER NOT NULL DEFAULT 1,
  parent_id UUID REFERENCES memory_items(id) ON DELETE SET NULL,
  embedding vector(768),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memory_project_status ON memory_items(project_id, approval_status);
CREATE INDEX IF NOT EXISTS idx_memory_category ON memory_items(category);

-- 4. Reuniões
CREATE TABLE IF NOT EXISTS meetings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'three_way', -- three_way | solo_chatgpt | solo_gemini
  voice_mode TEXT NOT NULL DEFAULT 'hybrid', -- realtime | hybrid | text
  recording_consent BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active', -- active | review_pending | closed
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  minutes_json JSONB,
  minutes_markdown TEXT,
  total_estimated_cost_usd NUMERIC(10, 6) NOT NULL DEFAULT 0
);

-- 5. Transcrições em tempo real
CREATE TABLE IF NOT EXISTS transcript_entries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  speaker TEXT NOT NULL, -- user | chatgpt | gemini | system
  content TEXT NOT NULL,
  turn_type TEXT NOT NULL DEFAULT 'speech', -- speech | debate | interruption | command | document_ref
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transcript_meeting ON transcript_entries(meeting_id, created_at);

-- 6. Decisões
CREATE TABLE IF NOT EXISTS decisions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
  meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | superseded
  proposed_by TEXT NOT NULL DEFAULT 'user', -- user | chatgpt | gemini
  approved_by TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Tarefas Pendentes
CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
  meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT 'Usuário',
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | in_progress | done | cancelled
  priority TEXT NOT NULL DEFAULT 'medium', -- low | medium | high
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Documentos Compartilhados na Sala
CREATE TABLE IF NOT EXISTS documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
  meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'text/plain',
  content_text TEXT NOT NULL,
  drive_file_id TEXT,
  uploaded_by TEXT NOT NULL DEFAULT 'user',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Monitoramento de Consumo e Custos das APIs
CREATE TABLE IF NOT EXISTS api_usage_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL,
  provider TEXT NOT NULL, -- openai | gemini
  model TEXT NOT NULL,
  modality TEXT NOT NULL DEFAULT 'text', -- text | audio_realtime | embedding
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  audio_seconds NUMERIC(10, 2) NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(10, 6) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- SEED INICIAL: PROJETOS E MEMÓRIA COMPARTILHADA (Seções 7, 8, 11, 12)
-- ============================================================

INSERT INTO projects (slug, name, status, description, drive_folder_path)
VALUES
  (
    'projeto-lucas',
    'Projeto Lucas',
    'active',
    'Assistente comercial inteligente (Anna) para o fotógrafo Lucas — qualificação, orçamentos, agenda e fechamento de contratos.',
    'Memória Compartilhada IA/02 - Projetos/Projeto Lucas'
  ),
  (
    'projeto-imobiliaria',
    'Projeto Imobiliária',
    'proposal',
    'Ideia preliminar de adaptação do sistema de atendimento/qualificação para imobiliária (modelo por comissão em avaliação).',
    'Memória Compartilhada IA/02 - Projetos/Projeto Imobiliária'
  ),
  (
    'projetos-futuros',
    'Projetos Futuros',
    'proposal',
    'Espaço para incubação e análise de viabilidade de novos projetos.',
    'Memória Compartilhada IA/02 - Projetos/Projetos Futuros'
  )
ON CONFLICT (slug) DO NOTHING;

-- Memória Global (project_id IS NULL)
INSERT INTO memory_items (project_id, category, title, content, fact_type, author, source, approval_status)
SELECT NULL, 'contexto_geral', 'Infraestrutura Disponível do Proprietário',
  'Infraestrutura atual: ChatGPT Plus, Google AI Pro, Google Antigravity, Docker local no Windows, n8n self-hosted, Evolution API, Google Drive e Google Calendar. Priorizar soluções gratuitas/open-source e avisar previamente sobre qualquer custo adicional. Assinaturas ChatGPT Plus e Google AI Pro não garantem créditos nas APIs.',
  'fact', 'user', 'manual', 'approved'
WHERE NOT EXISTS (SELECT 1 FROM memory_items WHERE title = 'Infraestrutura Disponível do Proprietário');

INSERT INTO memory_items (project_id, category, title, content, fact_type, author, source, approval_status)
SELECT NULL, 'preferencias_regras', 'Regras de Governança da Equipe Multi-IA',
  '1) Consultar a memória antes de discutir um projeto. 2) Não inventar dados ausentes. 3) Diferenciar fatos, sugestões e decisões aprovadas. 4) Não substituir decisões anteriores sem autorização do usuário. 5) Apresentar críticas fundamentadas — não concordar automaticamente. 6) Nunca armazenar senhas, tokens ou chaves de API em documentos compartilhados.',
  'approved_decision', 'user', 'manual', 'approved'
WHERE NOT EXISTS (SELECT 1 FROM memory_items WHERE title = 'Regras de Governança da Equipe Multi-IA');

-- Memória Inicial: Projeto Lucas
INSERT INTO memory_items (project_id, category, title, content, fact_type, author, source, approval_status)
SELECT p.id, 'contexto_geral', 'Identidade e Objetivo — Projeto Lucas',
  'Projeto piloto de assistente inteligente de atendimento comercial para o fotógrafo Lucas. Nome da assistente: Anna, assistente do Lucas. Tom humanizado, alegre, natural, objetivo, leve e profissional, com uso moderado de emojis. Responder apenas ao solicitado, sem inventar preços/condições/disponibilidade e sem alegar falsamente ser humana. Ao fechar negócio, informar que Lucas entrará em contato. Público-alvo: casamentos, ensaios e outros serviços fotográficos (~5 contatos/dia).',
  'approved_decision', 'user', 'manual', 'approved'
FROM projects p WHERE p.slug = 'projeto-lucas'
  AND NOT EXISTS (SELECT 1 FROM memory_items WHERE title = 'Identidade e Objetivo — Projeto Lucas');

INSERT INTO memory_items (project_id, category, title, content, fact_type, author, source, approval_status)
SELECT p.id, 'regras_comerciais', 'Pacotes de Casamento e Modelo Comercial — Projeto Lucas',
  'Pacotes de casamento: Pacote 1 = R$ 4.000; Pacote 1 + Álbum = R$ 5.200; Pacote 2 = R$ 7.000; Pacote 2 + Álbum = R$ 8.200. Não inventar detalhes não documentados. Modelo comercial do piloto: mensalidade proposta R$ 800/mês com primeiro mês gratuito, manutenção e ajustes incluídos, custos operacionais considerados no preço final, 1 único fotógrafo piloto.',
  'approved_decision', 'user', 'manual', 'approved'
FROM projects p WHERE p.slug = 'projeto-lucas'
  AND NOT EXISTS (SELECT 1 FROM memory_items WHERE title = 'Pacotes de Casamento e Modelo Comercial — Projeto Lucas');

INSERT INTO memory_items (project_id, category, title, content, fact_type, author, source, approval_status)
SELECT p.id, 'arquitetura', 'Estado Atual Informado — Projeto Lucas',
  'n8n instalado localmente via Docker, integração com Gemini implementada, memória de atendimento criada no n8n, atendimento testado no Instagram e WhatsApp com Evolution API. Próximas etapas planejadas: Google Calendar com consulta real, prevenção de duplicidade, confirmação automática, contrato DOCX -> PDF, assinatura digital, follow-up comercial, migração para VPS e monitoramento de custos.',
  'fact', 'user', 'manual', 'approved'
FROM projects p WHERE p.slug = 'projeto-lucas'
  AND NOT EXISTS (SELECT 1 FROM memory_items WHERE title = 'Estado Atual Informado — Projeto Lucas');

-- Memória Inicial: Projeto Imobiliária (PROPOSTA — NÃO DECISÃO DEFINITIVA)
INSERT INTO memory_items (project_id, category, title, content, fact_type, author, source, approval_status)
SELECT p.id, 'contexto_geral', 'Proposta Preliminar — Projeto Imobiliária',
  'STATUS: PROPOSTA EM AVALIAÇÃO (NÃO É DECISÃO DEFINITIVA). Ideia preliminar de adaptar o sistema para imobiliária: atendimento receptivo, prospecção ativa autorizada, qualificação de leads, apresentação de imóveis, agendamento de visitas, follow-up e CRM. Modelo comercial em avaliação: comissão de referência de 0,5% por contrato fechado (ex.: imóvel R$ 200.000 -> R$ 1.000).',
  'suggestion', 'user', 'manual', 'approved'
FROM projects p WHERE p.slug = 'projeto-imobiliaria'
  AND NOT EXISTS (SELECT 1 FROM memory_items WHERE title = 'Proposta Preliminar — Projeto Imobiliária');

-- Tarefas Iniciais: Projeto Lucas
INSERT INTO tasks (project_id, title, description, owner, status, priority)
SELECT p.id, t.title, t.description, t.owner, 'pending', t.priority
FROM projects p
CROSS JOIN (
  VALUES
    ('Integrar Google Calendar com consulta real', 'Conectar OAuth2 do Google Calendar no n8n e validar horários ocupados para evitar agendamentos duplicados.', 'Gemini / Usuário', 'high'),
    ('Integrar assinatura digital no contrato PDF', 'Avaliar opções gratuitas/econômicas de assinatura digital (Autentique, ZapSign ou Gov.br) após validação do piloto.', 'ChatGPT / Usuário', 'medium'),
    ('Planejar migração para VPS', 'Definir VPS econômica com Docker Compose, domínio fixo, HTTPS e backup automático do banco.', 'Gemini / Usuário', 'medium')
) AS t(title, description, owner, priority)
WHERE p.slug = 'projeto-lucas'
  AND NOT EXISTS (SELECT 1 FROM tasks WHERE title = t.title);
