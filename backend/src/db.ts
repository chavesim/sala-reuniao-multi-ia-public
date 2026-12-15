import { Pool } from 'pg';
import { config } from './config.js';

export const pool = new Pool({
  connectionString: config.databaseUrl,
});

export interface MemoryItem {
  id: string;
  project_id: string | null;
  category: string;
  title: string;
  content: string;
  fact_type: 'fact' | 'suggestion' | 'approved_decision';
  author: string;
  source: string;
  approval_status: string;
  version: number;
  created_at: string;
  updated_at: string;
}

/**
 * Recuperação seletiva de memória:
 * - Respeita isolamento estrito por projeto (global + projeto selecionado)
 * - Nunca envia todo o histórico desnecessariamente: prioriza itens aprovados e mais relevantes ao tema atual
 */
export async function getRelevantMemory(
  projectId: string | null,
  queryText: string,
  limit = 10
): Promise<MemoryItem[]> {
  const tokens = queryText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3)
    .slice(0, 12);

  const res = await pool.query<MemoryItem>(
    `SELECT id, project_id, category, title, content, fact_type, author, source, approval_status, version, created_at, updated_at
     FROM memory_items
     WHERE approval_status IN ('approved', 'temporary')
       AND (project_id IS NULL OR project_id = $1)
     ORDER BY
       CASE WHEN project_id = $1 THEN 0 ELSE 1 END,
       CASE WHEN fact_type = 'approved_decision' THEN 0 WHEN fact_type = 'fact' THEN 1 ELSE 2 END,
       updated_at DESC
     LIMIT 40`,
    [projectId]
  );

  if (tokens.length === 0 || res.rows.length <= limit) {
    return res.rows.slice(0, limit);
  }

  const scored = res.rows.map((item) => {
    const hay = `${item.title} ${item.category} ${item.content}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    let score = item.project_id === projectId ? 3 : 1;
    if (item.category === 'preferencias_regras' || item.category === 'contexto_geral') score += 2;
    for (const tk of tokens) {
      if (hay.includes(tk)) score += 3;
    }
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}

export async function getMonthlySpentUsd(): Promise<number> {
  const res = await pool.query<{ total: string }>(
    `SELECT COALESCE(SUM(estimated_cost_usd), 0)::text AS total
     FROM api_usage_logs
     WHERE created_at >= date_trunc('month', NOW())`
  );
  return Number(res.rows[0]?.total || 0);
}

export async function logApiUsage(params: {
  meetingId: string | null;
  provider: 'openai' | 'gemini';
  model: string;
  modality: 'text' | 'audio_realtime' | 'embedding';
  inputTokens: number;
  outputTokens: number;
  audioSeconds?: number;
  estimatedCostUsd: number;
}): Promise<void> {
  await pool.query(
    `INSERT INTO api_usage_logs (meeting_id, provider, model, modality, input_tokens, output_tokens, audio_seconds, estimated_cost_usd)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      params.meetingId,
      params.provider,
      params.model,
      params.modality,
      params.inputTokens,
      params.outputTokens,
      params.audioSeconds || 0,
      params.estimatedCostUsd,
    ]
  );
  if (params.meetingId) {
    await pool.query(
      `UPDATE meetings
       SET total_estimated_cost_usd = total_estimated_cost_usd + $2
       WHERE id = $1`,
      [params.meetingId, params.estimatedCostUsd]
    );
  }
}
