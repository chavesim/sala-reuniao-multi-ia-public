import http from 'node:http';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import { config } from './config.js';
import { getMonthlySpentUsd, getRelevantMemory, pool } from './db.js';
import { ensureAdminUser, requireAuth, signToken, verifyToken } from './auth.js';
import { buildParticipantSystemPrompt, ROLE_LABELS, type AiRole } from './ai/prompts.js';
import { generateAiTurn, type ChatTurnMessage } from './ai/llmProviders.js';
import { askChatGptArchitect, chatGptConnected, completeChatGptSignIn, startChatGptSignIn } from './ai/chatgptPlan.js';
import { parsePortugueseCommand, TurnController, type MeetingMode } from './turnController.js';
import { RealtimeVoiceBridge } from './ai/realtimeBridge.js';
import {
  archiveMinutesToLocalDriveMirror,
  generateMeetingMinutes,
  notifyN8nMinutesWebhook,
  type StructuredMinutes,
} from './ai/minutesGenerator.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

app.get('/api/chatgpt/status', requireAuth, (req, res) => {
  res.set('Cache-Control', 'no-store').json({ connected: chatGptConnected(req.user!.id) });
});

app.post('/api/chatgpt/connect', requireAuth, async (req, res) => {
  if (req.user?.role !== 'owner') {
    res.sendStatus(403);
    return;
  }
  try {
    const url = await startChatGptSignIn(req.user.id);
    res.set('Cache-Control', 'no-store').json({ url });
  } catch {
    res.status(503).json({ error: 'Não foi possível iniciar a conexão com o ChatGPT.' });
  }
});

app.get('/auth/chatgpt/callback', async (req, res) => {
  let connected = false;
  try {
    connected = await completeChatGptSignIn(new URL(req.originalUrl, 'http://127.0.0.1').searchParams);
  } catch {
    // OAuth errors can contain credentials. Return only a generic status.
  }
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.redirect(303, 'http://localhost:5173/?chatgpt=' + (connected ? 'connected' : 'failed'));
});

// --- HEALTH & STATUS ---
app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    const monthlySpentUsd = await getMonthlySpentUsd();
    res.json({
      status: 'ok',
      db: 'connected',
      providers: {
        geminiConfigured: Boolean(config.geminiApiKey),
        geminiTextModel: config.geminiTextModel,
        geminiLiveModel: config.geminiLiveModel,
        strategistVoice: config.geminiStrategistVoice,
        techVoice: config.geminiTechVoice,
      },
      budget: {
        monthlySpentUsd,
        monthlyLimitUsd: config.monthlyBudgetLimitUsd,
      },
    });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err instanceof Error ? err.message : 'DB error' });
  }
});

// --- AUTH ---
app.post('/api/auth/login', async (req, res) => {
  const schema = z.object({ email: z.string().email(), password: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'E-mail e senha obrigatórios.' });
    return;
  }
  const { email, password } = parsed.data;
  const r = await pool.query('SELECT id, email, name, role, password_hash FROM users WHERE email = $1', [email]);
  const u = r.rows[0];
  if (!u || !(await bcrypt.compare(password, u.password_hash))) {
    res.status(401).json({ error: 'Credenciais inválidas.' });
    return;
  }
  const user = { id: u.id, email: u.email, name: u.name, role: u.role };
  res.json({ token: signToken(user), user });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

app.post('/api/settings/keys', requireAuth, (req, res) => {
  const schema = z.object({ geminiApiKey: z.string().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Payload inválido.' });
    return;
  }
  if (typeof parsed.data.geminiApiKey === 'string' && parsed.data.geminiApiKey.trim()) {
    config.geminiApiKey = parsed.data.geminiApiKey.trim();
  }
  res.json({ ok: true, geminiConfigured: Boolean(config.geminiApiKey) });
});

// --- PROJECTS ---
app.get('/api/projects', requireAuth, async (_req, res) => {
  const r = await pool.query('SELECT * FROM projects ORDER BY created_at ASC');
  res.json({ projects: r.rows });
});

app.post('/api/projects', requireAuth, async (req, res) => {
  const schema = z.object({
    name: z.string().min(2),
    description: z.string().default(''),
    status: z.enum(['active', 'proposal', 'archived']).default('active'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dados do projeto inválidos.' });
    return;
  }
  const slug = parsed.data.name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const r = await pool.query(
    `INSERT INTO projects (slug, name, description, status, drive_folder_path)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [slug, parsed.data.name, parsed.data.description, parsed.data.status, `Memória Compartilhada IA/02 - Projetos/${parsed.data.name}`]
  );
  res.status(201).json({ project: r.rows[0] });
});

// --- SHARED MEMORY ---
app.get('/api/memory', requireAuth, async (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
  const r = await pool.query(
    `SELECT * FROM memory_items
     WHERE ($1::uuid IS NULL OR project_id IS NULL OR project_id = $1::uuid)
     ORDER BY
       CASE WHEN approval_status = 'pending_approval' THEN 0 ELSE 1 END,
       updated_at DESC
     LIMIT 100`,
    [projectId]
  );
  res.json({ items: r.rows });
});

app.post('/api/memory', requireAuth, async (req, res) => {
  const schema = z.object({
    projectId: z.string().uuid().nullable().optional(),
    category: z.string().default('contexto_geral'),
    title: z.string().min(2),
    content: z.string().min(2),
    factType: z.enum(['fact', 'suggestion', 'approved_decision']).default('fact'),
    approvalStatus: z.enum(['temporary', 'pending_approval', 'approved']).default('approved'),
    author: z.string().default('user'),
    source: z.string().default('manual'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Registro de memória inválido.' });
    return;
  }
  const d = parsed.data;
  const r = await pool.query(
    `INSERT INTO memory_items (project_id, category, title, content, fact_type, author, source, approval_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [d.projectId || null, d.category, d.title, d.content, d.factType, d.author, d.source, d.approvalStatus]
  );
  res.status(201).json({ item: r.rows[0] });
});

app.patch('/api/memory/:id/status', requireAuth, async (req, res) => {
  const schema = z.object({
    approvalStatus: z.enum(['approved', 'rejected', 'pending_approval', 'temporary']),
    content: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status inválido.' });
    return;
  }
  const r = await pool.query(
    `UPDATE memory_items
     SET approval_status = $2,
         content = COALESCE($3, content),
         version = version + CASE WHEN $3 IS NOT NULL THEN 1 ELSE 0 END,
         updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [req.params.id, parsed.data.approvalStatus, parsed.data.content || null]
  );
  res.json({ item: r.rows[0] });
});

// --- DECISIONS, TASKS, DOCUMENTS, MEETINGS, USAGE ---
app.get('/api/decisions', requireAuth, async (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
  const r = await pool.query(
    `SELECT * FROM decisions WHERE ($1::uuid IS NULL OR project_id = $1::uuid) ORDER BY created_at DESC LIMIT 80`,
    [projectId]
  );
  res.json({ decisions: r.rows });
});

app.post('/api/decisions', requireAuth, async (req, res) => {
  const schema = z.object({
    projectId: z.string().uuid().nullable().optional(),
    meetingId: z.string().uuid().nullable().optional(),
    title: z.string().min(2),
    description: z.string().min(2),
    status: z.enum(['pending', 'approved', 'rejected']).default('approved'),
    proposedBy: z.string().default('user'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Decisão inválida.' });
    return;
  }
  const d = parsed.data;
  const r = await pool.query(
    `INSERT INTO decisions (project_id, meeting_id, title, description, status, proposed_by, approved_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [d.projectId || null, d.meetingId || null, d.title, d.description, d.status, d.proposedBy, d.status === 'approved' ? 'Usuário' : null]
  );
  res.status(201).json({ decision: r.rows[0] });
});

app.patch('/api/decisions/:id', requireAuth, async (req, res) => {
  const schema = z.object({ status: z.enum(['pending', 'approved', 'rejected', 'superseded']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status inválido.' });
    return;
  }
  const r = await pool.query(
    `UPDATE decisions SET status = $2, approved_by = CASE WHEN $2='approved' THEN 'Usuário' ELSE approved_by END, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [req.params.id, parsed.data.status]
  );
  res.json({ decision: r.rows[0] });
});

app.get('/api/tasks', requireAuth, async (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
  const r = await pool.query(
    `SELECT * FROM tasks WHERE ($1::uuid IS NULL OR project_id = $1::uuid) ORDER BY created_at DESC LIMIT 100`,
    [projectId]
  );
  res.json({ tasks: r.rows });
});

app.post('/api/tasks', requireAuth, async (req, res) => {
  const schema = z.object({
    projectId: z.string().uuid().nullable().optional(),
    meetingId: z.string().uuid().nullable().optional(),
    title: z.string().min(2),
    description: z.string().default(''),
    owner: z.string().default('Usuário'),
    dueDate: z.string().optional(),
    priority: z.enum(['low', 'medium', 'high']).default('medium'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Tarefa inválida.' });
    return;
  }
  const t = parsed.data;
  const r = await pool.query(
    `INSERT INTO tasks (project_id, meeting_id, title, description, owner, due_date, priority)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [t.projectId || null, t.meetingId || null, t.title, t.description, t.owner, t.dueDate || null, t.priority]
  );
  res.status(201).json({ task: r.rows[0] });
});

app.patch('/api/tasks/:id', requireAuth, async (req, res) => {
  const schema = z.object({ status: z.enum(['pending', 'in_progress', 'done', 'cancelled']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status inválido.' });
    return;
  }
  const r = await pool.query(`UPDATE tasks SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [
    req.params.id,
    parsed.data.status,
  ]);
  res.json({ task: r.rows[0] });
});

app.get('/api/documents', requireAuth, async (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
  const r = await pool.query(
    `SELECT id, project_id, meeting_id, title, mime_type, LEFT(content_text, 400) AS preview, uploaded_by, created_at
     FROM documents WHERE ($1::uuid IS NULL OR project_id = $1::uuid) ORDER BY created_at DESC LIMIT 50`,
    [projectId]
  );
  res.json({ documents: r.rows });
});

app.post('/api/documents', requireAuth, async (req, res) => {
  const schema = z.object({
    projectId: z.string().uuid().nullable().optional(),
    meetingId: z.string().uuid().nullable().optional(),
    title: z.string().min(2),
    mimeType: z.string().default('text/plain'),
    contentText: z.string().min(1).max(200_000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Documento inválido.' });
    return;
  }
  const d = parsed.data;
  const r = await pool.query(
    `INSERT INTO documents (project_id, meeting_id, title, mime_type, content_text)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [d.projectId || null, d.meetingId || null, d.title, d.mimeType, d.contentText]
  );
  res.status(201).json({ document: r.rows[0] });
});

app.get('/api/meetings', requireAuth, async (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : null;
  const r = await pool.query(
    `SELECT m.*, p.name AS project_name
     FROM meetings m
     LEFT JOIN projects p ON p.id = m.project_id
     WHERE ($1::uuid IS NULL OR m.project_id = $1::uuid)
     ORDER BY m.started_at DESC LIMIT 40`,
    [projectId]
  );
  res.json({ meetings: r.rows });
});

app.post('/api/meetings', requireAuth, async (req, res) => {
  const schema = z.object({
    projectId: z.string().uuid().nullable().optional(),
    title: z.string().min(2).default('Reunião Executiva Gemini Dual'),
    mode: z.enum(['three_way', 'solo_estrategista', 'solo_tecnico']).default('three_way'),
    voiceMode: z.enum(['realtime', 'hybrid', 'text']).default('realtime'),
    useChatGptArchitect: z.boolean().default(false),
    recordingConsent: z.boolean().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parâmetros de reunião inválidos.' });
    return;
  }
  const d = parsed.data;
  if (d.useChatGptArchitect &&
      (d.voiceMode === 'realtime' || req.user?.role !== 'owner' || !chatGptConnected(req.user.id))) {
    res.status(409).json({ error: 'Conecte o ChatGPT e use o modo híbrido ou texto para o GPT Arquiteto.' });
    return;
  }
  const r = await pool.query(
    `INSERT INTO meetings (project_id, title, mode, voice_mode, recording_consent, use_chatgpt_architect)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [d.projectId || null, d.title, d.mode, d.voiceMode, d.recordingConsent, d.useChatGptArchitect]
  );
  res.status(201).json({ meeting: r.rows[0] });
});

app.get('/api/meetings/:id/transcript', requireAuth, async (req, res) => {
  const r = await pool.query(
    `SELECT * FROM transcript_entries WHERE meeting_id = $1 ORDER BY created_at ASC`,
    [req.params.id]
  );
  res.json({ transcript: r.rows });
});

app.post('/api/meetings/:id/end', requireAuth, async (req, res) => {
  const mRes = await pool.query(
    `SELECT m.*, p.name AS project_name FROM meetings m LEFT JOIN projects p ON p.id = m.project_id WHERE m.id = $1`,
    [req.params.id]
  );
  const meeting = mRes.rows[0];
  if (!meeting) {
    res.status(404).json({ error: 'Reunião não encontrada.' });
    return;
  }
  const tRes = await pool.query(
    `SELECT speaker, content FROM transcript_entries WHERE meeting_id = $1 ORDER BY created_at ASC`,
    [meeting.id]
  );
  const durationSec = Math.max(1, Math.round((Date.now() - new Date(meeting.started_at).getTime()) / 1000));
  const techLabel = meeting.use_chatgpt_architect ? 'GPT Arquiteto' : 'Gemini Técnico';
  const participants =
    meeting.mode === 'solo_estrategista'
      ? ['Usuário', 'Gemini Estratégico']
      : meeting.mode === 'solo_tecnico'
        ? ['Usuário', techLabel]
        : ['Usuário', 'Gemini Estratégico', techLabel];

  const { minutes, markdown } = await generateMeetingMinutes({
    meetingId: meeting.id,
    projectName: meeting.project_name || 'Contexto Geral',
    participants,
    durationSeconds: durationSec,
    transcript: tRes.rows as ChatTurnMessage[],
  });

  await pool.query(
    `UPDATE meetings
     SET status = 'review_pending', ended_at = NOW(), duration_seconds = $2, minutes_json = $3, minutes_markdown = $4
     WHERE id = $1`,
    [meeting.id, durationSec, JSON.stringify(minutes), markdown]
  );

  res.json({ meetingId: meeting.id, minutes, markdown });
});

app.post('/api/meetings/:id/consolidate', requireAuth, async (req, res) => {
  const mRes = await pool.query(
    `SELECT m.*, p.name AS project_name FROM meetings m LEFT JOIN projects p ON p.id = m.project_id WHERE m.id = $1`,
    [req.params.id]
  );
  const meeting = mRes.rows[0];
  if (!meeting) {
    res.status(404).json({ error: 'Reunião não encontrada.' });
    return;
  }

  const minutes = (req.body.minutes || meeting.minutes_json) as StructuredMinutes;
  const markdown = (req.body.markdown || meeting.minutes_markdown || '') as string;

  for (const dec of minutes.decisoes_aprovadas || []) {
    await pool.query(
      `INSERT INTO decisions (project_id, meeting_id, title, description, status, proposed_by, approved_by)
       VALUES ($1, $2, $3, $4, 'approved', 'user', 'Usuário')`,
      [meeting.project_id, meeting.id, dec.titulo, dec.descricao]
    );
  }
  for (const dec of minutes.decisoes_pendentes || []) {
    await pool.query(
      `INSERT INTO decisions (project_id, meeting_id, title, description, status, proposed_by)
       VALUES ($1, $2, $3, $4, 'pending', 'system')`,
      [meeting.project_id, meeting.id, dec.titulo, dec.descricao]
    );
  }
  for (const task of minutes.tarefas || []) {
    await pool.query(
      `INSERT INTO tasks (project_id, meeting_id, title, owner, due_date, priority)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [meeting.project_id, meeting.id, task.titulo, task.responsavel || 'Usuário', task.prazo || null, task.prioridade || 'medium']
    );
  }
  for (const mem of minutes.memorias_sugeridas || []) {
    await pool.query(
      `INSERT INTO memory_items (project_id, category, title, content, fact_type, author, source, approval_status)
       VALUES ($1, $2, $3, $4, $5, 'user', 'meeting', 'approved')`,
      [meeting.project_id, mem.categoria || 'decisoes', mem.titulo, mem.conteudo, mem.tipo || 'approved_decision']
    );
  }

  await pool.query(
    `UPDATE memory_items SET approval_status = 'approved', updated_at = NOW()
     WHERE approval_status = 'temporary' AND ($1::uuid IS NULL OR project_id = $1::uuid)`,
    [meeting.project_id]
  );

  await pool.query(
    `UPDATE meetings SET status = 'closed', minutes_json = $2, minutes_markdown = $3 WHERE id = $1`,
    [meeting.id, JSON.stringify(minutes), markdown]
  );

  const archivedPath = await archiveMinutesToLocalDriveMirror({
    projectName: meeting.project_name || 'Geral',
    meetingId: meeting.id,
    markdown,
  });

  const n8nNotified = await notifyN8nMinutesWebhook({
    meetingId: meeting.id,
    project: meeting.project_name || 'Geral',
    minutes,
    markdown,
  });

  res.json({ status: 'consolidated', archivedPath, n8nNotified });
});

app.get('/api/usage', requireAuth, async (_req, res) => {
  const monthlySpentUsd = await getMonthlySpentUsd();
  const byModel = await pool.query(
    `SELECT provider, model, modality,
            SUM(input_tokens)::int AS input_tokens,
            SUM(output_tokens)::int AS output_tokens,
            SUM(estimated_cost_usd)::float AS cost_usd,
            COUNT(*)::int AS calls
     FROM api_usage_logs
     WHERE created_at >= date_trunc('month', NOW())
     GROUP BY provider, model, modality
     ORDER BY cost_usd DESC`
  );
  res.json({
    monthlySpentUsd,
    monthlyLimitUsd: config.monthlyBudgetLimitUsd,
    breakdown: byModel.rows,
  });
});

// ============================================================
// WEBSOCKET SERVER — SALA DE REUNIÃO DUAL GEMINI 3.8 LIVE
// ============================================================
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

interface RoomState {
  meetingId: string | null;
  projectId: string | null;
  projectName: string;
  projectDescription: string;
  voiceMode: 'realtime' | 'hybrid' | 'text';
  turnController: TurnController;
  history: ChatTurnMessage[];
  realtimeBridge: RealtimeVoiceBridge | null;
  useChatGptArchitect: boolean;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
  const token = url.searchParams.get('token') || '';
  const user = verifyToken(token);
  if (!user) {
    ws.close(4001, 'Unauthorized');
    return;
  }

  const state: RoomState = {
    meetingId: null,
    projectId: null,
    projectName: 'Projeto Lucas',
    projectDescription: '',
    voiceMode: 'realtime',
    turnController: new TurnController(config.debateMaxRounds),
    history: [],
    realtimeBridge: null,
    useChatGptArchitect: false,
  };

  const broadcastState = () => {
    sendJson(ws, {
      type: 'room_state',
      meetingId: state.meetingId,
      projectId: state.projectId,
      projectName: state.projectName,
      mode: state.turnController.mode,
      voiceMode: state.voiceMode,
      activeSpeaker: state.turnController.activeSpeaker,
      muted: state.turnController.muted,
      isDebating: state.turnController.isDebating,
      debateRound: state.turnController.debateRound,
      debateMaxRounds: state.turnController.debateMaxRounds,
      realtimeReady: {
        estrategista: state.realtimeBridge?.isProviderReady('estrategista') || false,
        tecnico: state.realtimeBridge?.isProviderReady('tecnico') || false,
      },
    });
  };

  const appendTranscript = async (
    speaker: 'user' | 'estrategista' | 'tecnico' | 'system',
    content: string,
    turnType = 'speech'
  ) => {
    state.history.push({ speaker, content });
    if (state.meetingId) {
      await pool.query(
        `INSERT INTO transcript_entries (meeting_id, speaker, content, turn_type) VALUES ($1, $2, $3, $4)`,
        [state.meetingId, speaker, content, turnType]
      );
    }
    sendJson(ws, {
      type: 'transcript',
      entry: {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        speaker,
        content,
        turn_type: turnType,
        created_at: new Date().toISOString(),
      },
    });
  };

  const loadDocsSummary = async (): Promise<string> => {
    if (!state.projectId) return '';
    const dRes = await pool.query(
      `SELECT title, LEFT(content_text, 1200) AS snippet FROM documents WHERE project_id = $1 ORDER BY created_at DESC LIMIT 3`,
      [state.projectId]
    );
    return dRes.rows.map((d) => `### ${d.title}\n${d.snippet}`).join('\n\n');
  };

  const executeSpeakerQueue = async (queue: AiRole[], queryForMemory: string, isDebate: boolean) => {
    if (queue.length === 0) {
      await appendTranscript('system', 'Nenhum consultor está ativo/desmutado para responder a este turno.', 'command');
      return;
    }

    state.turnController.isDebating = isDebate;
    const memories = await getRelevantMemory(state.projectId, queryForMemory, 10);
    const docsSummary = await loadDocsSummary();

    for (let idx = 0; idx < queue.length; idx++) {
      const speaker = queue[idx];
      if (isDebate) {
        state.turnController.debateRound = Math.floor(idx / 2) + 1;
      }

      const signal = state.turnController.beginTurn(speaker);
      broadcastState();

      const systemPrompt = buildParticipantSystemPrompt({
        role: speaker,
        projectName: state.projectName,
        projectDescription: state.projectDescription,
        memories,
        documentsSummary: speaker === 'tecnico' && state.useChatGptArchitect ? '' : docsSummary,
        isVoiceMode: state.voiceMode !== 'text',
      });

      const extraDirective = isDebate
        ? `Rodada ${state.turnController.debateRound} de ${state.turnController.debateMaxRounds} do debate. Responda diretamente ao último argumento com objetividade e contraponto fundamentado (máx. 3 frases).`
        : undefined;

      if (state.voiceMode === 'realtime' && (await state.realtimeBridge?.ensureConnected(speaker))) {
        await new Promise<void>((resolve) => {
          const bridge = state.realtimeBridge;
          const promptLine = extraDirective
            ? `[Proprietário]: ${queryForMemory}\n[Instrução]: ${extraDirective}`
            : `[Proprietário]: ${queryForMemory}`;
          void bridge?.triggerVoiceResponse(speaker, promptLine).then((started) => {
            if (!started) {
              resolve();
              return;
            }
            const check = setInterval(() => {
              if (signal.aborted || state.turnController.activeSpeaker !== speaker) {
                clearInterval(check);
                resolve();
              }
            }, 120);
            setTimeout(() => {
              clearInterval(check);
              resolve();
            }, 30000);
          });
        });
      } else {
        try {
          const isArchitect = speaker === 'tecnico' && state.useChatGptArchitect;
          const res = isArchitect ? {
            text: await askChatGptArchitect(
              user.id,
              systemPrompt.replace('VOCÊ É: Gemini Técnico', 'VOCÊ É: GPT Arquiteto') +
                '\nResponda em português com até três frases. ' + (extraDirective || ''),
              JSON.stringify(state.history.slice(-16)),
              signal
            ),
            estimatedCostUsd: 0,
            simulated: false,
          } : await generateAiTurn({
            role: speaker,
            meetingId: state.meetingId,
            systemPrompt,
            history: state.history,
            extraDirective,
            signal,
          });
          if (signal.aborted) break;

          await appendTranscript(speaker, res.text, isDebate ? 'debate' : 'speech');
          const other: AiRole = speaker === 'estrategista' ? 'tecnico' : 'estrategista';
          state.realtimeBridge?.injectContext(other, ROLE_LABELS[speaker], res.text);

          sendJson(ws, {
            type: 'ai_speak_text',
            speaker,
            text: res.text,
            estimatedCostUsd: res.estimatedCostUsd,
            simulated: Boolean(res.simulated),
          });
        } catch (err) {
          if (signal.aborted) break;
          const label = speaker === 'tecnico' && state.useChatGptArchitect ? 'GPT Arquiteto' : ROLE_LABELS[speaker];
          await appendTranscript('system', `Erro ao consultar ${label}: ${err instanceof Error ? err.message : 'erro desconhecido'}`, 'command');
        }
      }

      state.turnController.endTurn(speaker);
      broadcastState();
      if (signal.aborted) break;
    }

    if (isDebate && state.turnController.isDebating) {
      state.turnController.isDebating = false;
      state.turnController.debateRound = 0;
      await appendTranscript(
        'system',
        `Debate encerrado após ${state.turnController.debateMaxRounds} rodadas. Se houver divergências, a decisão final é sua — ou autorize mais rodadas.`,
        'command'
      );
      broadcastState();
    }
  };

  ws.on('message', async (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as Record<string, unknown>;

      if (msg.type === 'join_meeting') {
        const meetingId = String(msg.meetingId || '');
        const mRes = await pool.query(
          `SELECT m.*, p.name AS project_name, p.description AS project_description
           FROM meetings m LEFT JOIN projects p ON p.id = m.project_id WHERE m.id = $1`,
          [meetingId]
        );
        const m = mRes.rows[0];
        if (!m) {
          sendJson(ws, { type: 'warning', message: 'Reunião não encontrada.' });
          return;
        }
        const voiceMode = (msg.voiceMode as RoomState['voiceMode']) || m.voice_mode;
        if (m.use_chatgpt_architect &&
            ((voiceMode !== 'hybrid' && voiceMode !== 'text') || user.role !== 'owner' || !chatGptConnected(user.id))) {
          sendJson(ws, { type: 'warning', message: 'Conecte o ChatGPT e use o modo híbrido ou texto para o GPT Arquiteto.' });
          return;
        }
        state.useChatGptArchitect = m.use_chatgpt_architect;
        state.meetingId = meetingId;
        state.voiceMode = voiceMode;
        state.turnController.mode = (msg.mode as MeetingMode) || m.mode;
        state.projectId = m.project_id;
        state.projectName = m.project_name || 'Contexto Geral';
        state.projectDescription = m.project_description || '';

        const tRes = await pool.query(
          `SELECT speaker, content FROM transcript_entries WHERE meeting_id = $1 ORDER BY created_at ASC`,
          [state.meetingId]
        );
        state.history = tRes.rows as ChatTurnMessage[];

        if (state.realtimeBridge) state.realtimeBridge.closeAll();
        if (state.voiceMode === 'realtime') {
          const memories = await getRelevantMemory(state.projectId, state.projectName, 10);
          const docsSummary = await loadDocsSummary();
          const stratVoice =
            typeof msg.strategistVoice === 'string' && msg.strategistVoice
              ? msg.strategistVoice
              : config.geminiStrategistVoice;
          const techVoice =
            typeof msg.techVoice === 'string' && msg.techVoice ? msg.techVoice : config.geminiTechVoice;

          const bridge = new RealtimeVoiceBridge(state.meetingId, {
            onSpeakingStart: (speaker) => {
              state.turnController.activeSpeaker = speaker;
              broadcastState();
            },
            onAudioDelta: (speaker, pcm24kBase64) => {
              sendJson(ws, { type: 'audio_delta', speaker, pcm24kBase64 });
            },
            onTranscriptDelta: (speaker, delta, final) => {
              sendJson(ws, { type: 'transcript_delta', speaker, delta, final });
            },
            onUserTranscript: (text) => {
              void appendTranscript('user', text, 'speech');
            },
            onInterrupted: (speaker) => {
              state.turnController.endTurn(speaker);
              sendJson(ws, { type: 'audio_clear' });
              broadcastState();
            },
            onTurnComplete: (speaker, fullText) => {
              if (fullText) {
                void appendTranscript(speaker, fullText, 'speech');
                const other: AiRole = speaker === 'estrategista' ? 'tecnico' : 'estrategista';
                bridge.injectContext(other, ROLE_LABELS[speaker], fullText);
              }
              state.turnController.endTurn(speaker);
              broadcastState();
            },
            onError: (speaker, message) => {
              sendJson(ws, { type: 'warning', message: `[${ROLE_LABELS[speaker]}] ${message}` });
            },
          });
          state.realtimeBridge = bridge;
          await Promise.all([
            bridge.connectConsultant(
              'estrategista',
              buildParticipantSystemPrompt({
                role: 'estrategista',
                projectName: state.projectName,
                projectDescription: state.projectDescription,
                memories,
                documentsSummary: docsSummary,
                isVoiceMode: true,
              }),
              stratVoice
            ),
            bridge.connectConsultant(
              'tecnico',
              buildParticipantSystemPrompt({
                role: 'tecnico',
                projectName: state.projectName,
                projectDescription: state.projectDescription,
                memories,
                documentsSummary: docsSummary,
                isVoiceMode: true,
              }),
              techVoice
            ),
          ]);
        }

        broadcastState();
        return;
      }

      if (msg.type === 'update_controls') {
        if (msg.mode) state.turnController.mode = msg.mode as MeetingMode;
        if (typeof msg.muteEstrategista === 'boolean') state.turnController.muted.estrategista = msg.muteEstrategista;
        if (typeof msg.muteTecnico === 'boolean') state.turnController.muted.tecnico = msg.muteTecnico;
        if (msg.voiceMode && !(state.useChatGptArchitect && msg.voiceMode === 'realtime')) {
          state.voiceMode = msg.voiceMode as RoomState['voiceMode'];
        }
        broadcastState();
        return;
      }

      if (msg.type === 'interrupt' || msg.type === 'request_floor') {
        const wasActive = state.turnController.interrupt();
        state.realtimeBridge?.cancelActiveVoice();
        sendJson(ws, { type: 'audio_clear' });
        if (msg.type === 'request_floor') {
          state.turnController.activeSpeaker = 'user';
        }
        if (wasActive) {
          await appendTranscript('system', 'Usuário interrompeu a fala e assumiu o turno.', 'interruption');
        }
        broadcastState();
        return;
      }

      if (msg.type === 'audio_chunk' && typeof msg.pcm16Base64 === 'string') {
        const target = (msg.target as AiRole) || 'estrategista';
        state.realtimeBridge?.pushUserAudioPcm16(target, msg.pcm16Base64);
        return;
      }

      if (msg.type === 'audio_stream_end') {
        const target = (msg.target as AiRole) || 'estrategista';
        state.realtimeBridge?.endUserAudioStream(target);
        return;
      }

      if (msg.type === 'start_debate') {
        const topic = String(msg.topic || 'o tema atual da reunião').trim();
        state.turnController.interrupt();
        state.realtimeBridge?.cancelActiveVoice();
        sendJson(ws, { type: 'audio_clear' });
        await appendTranscript('user', `Debatam: ${topic}`, 'debate');
        const queue = state.turnController.resolveSpeakerQueue({
          kind: 'start_debate',
          maxRounds: Number(msg.rounds || config.debateMaxRounds),
        });
        await executeSpeakerQueue(queue, topic, true);
        return;
      }

      if (msg.type === 'user_utterance') {
        const text = String(msg.text || '').trim();
        if (!text) return;

        state.turnController.interrupt();
        state.realtimeBridge?.cancelActiveVoice();
        sendJson(ws, { type: 'audio_clear' });

        await appendTranscript('user', text, 'speech');

        const cmd = parsePortugueseCommand(text, config.debateMaxRounds);
        if (cmd.kind === 'end_meeting') {
          sendJson(ws, { type: 'trigger_end_meeting' });
          return;
        }
        if (cmd.kind === 'save_memory') {
          const r = await pool.query(
            `INSERT INTO memory_items (project_id, category, title, content, fact_type, author, source, approval_status)
             VALUES ($1, 'decisoes', $2, $3, 'suggestion', 'user', 'meeting', 'pending_approval') RETURNING *`,
            [state.projectId, `Nota de reunião (${new Date().toLocaleDateString('pt-BR')})`, text]
          );
          await appendTranscript(
            'system',
            'Informação salva na memória temporária (pendente de aprovação no painel de Memória Compartilhada).',
            'command'
          );
          sendJson(ws, { type: 'memory_updated', item: r.rows[0] });
          return;
        }

        const forcedTarget = msg.target as AiRole | 'both' | undefined;
        let queue: AiRole[];
        if (forcedTarget === 'both') {
          queue = state.turnController.resolveSpeakerQueue({ kind: 'address_both' });
        } else if (forcedTarget === 'estrategista' || forcedTarget === 'tecnico') {
          queue = state.turnController.resolveSpeakerQueue({ kind: 'address_single', target: forcedTarget });
        } else {
          queue = state.turnController.resolveSpeakerQueue(cmd);
        }

        await executeSpeakerQueue(queue, text, cmd.kind === 'start_debate');
      }
    } catch (err) {
      sendJson(ws, { type: 'warning', message: err instanceof Error ? err.message : 'Erro no WebSocket' });
    }
  });

  ws.on('close', () => {
    state.turnController.interrupt();
    state.realtimeBridge?.closeAll();
  });

  broadcastState();
});

async function start() {
  await ensureAdminUser();
  await pool.query('ALTER TABLE meetings ADD COLUMN IF NOT EXISTS use_chatgpt_architect boolean NOT NULL DEFAULT false');
  server.listen(config.port, '0.0.0.0', () => {
    console.log(`Sala de Reunião Dual Gemini 3.8 Live rodando na porta ${config.port}`);
  });
}

start().catch((err) => {
  console.error('Falha ao iniciar backend:', err);
  process.exit(1);
});
