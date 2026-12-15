import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { config, estimateCostUsd } from '../config.js';
import { logApiUsage } from '../db.js';
import type { ChatTurnMessage } from './llmProviders.js';

export interface StructuredMinutes {
  data: string;
  duracao: string;
  participantes: string[];
  projeto: string;
  objetivos: string[];
  resumo_discussao: string;
  propostas_estrategista: string[];
  propostas_tecnico: string[];
  pontos_concordancia: string[];
  divergencias: string[];
  decisoes_aprovadas: Array<{ titulo: string; descricao: string }>;
  decisoes_pendentes: Array<{ titulo: string; descricao: string }>;
  tarefas: Array<{ titulo: string; responsavel: string; prazo: string; prioridade: 'low' | 'medium' | 'high' }>;
  custos_previstos: string[];
  proximos_passos: string[];
  memorias_sugeridas: Array<{
    categoria: string;
    titulo: string;
    conteudo: string;
    tipo: 'fact' | 'suggestion' | 'approved_decision';
  }>;
}

export function renderMinutesMarkdown(m: StructuredMinutes): string {
  const list = (items: string[]) => (items.length ? items.map((i) => `- ${i}`).join('\n') : '- Nenhum registro.');
  return `# Ata de Reunião — ${m.projeto}

- **Data:** ${m.data}
- **Duração:** ${m.duracao}
- **Participantes:** ${m.participantes.join(', ')}
- **Projeto discutido:** ${m.projeto}

## Objetivos
${list(m.objetivos)}

## Resumo da Discussão
${m.resumo_discussao}

## Propostas do Gemini Estratégico
${list(m.propostas_estrategista)}

## Propostas e Contrapontos do ${m.participantes.includes('GPT Arquiteto') ? 'GPT Arquiteto' : 'Gemini Técnico'}
${list(m.propostas_tecnico)}

## Pontos de Concordância
${list(m.pontos_concordancia)}

## Divergências (Para Decisão Humana)
${list(m.divergencias)}

## Decisões Aprovadas
${m.decisoes_aprovadas.length ? m.decisoes_aprovadas.map((d) => `- **${d.titulo}:** ${d.descricao}`).join('\n') : '- Nenhuma decisão aprovada nesta reunião.'}

## Decisões Pendentes
${m.decisoes_pendentes.length ? m.decisoes_pendentes.map((d) => `- **${d.titulo}:** ${d.descricao}`).join('\n') : '- Nenhuma pendência.'}

## Tarefas, Responsáveis e Prazos
${m.tarefas.length ? m.tarefas.map((t) => `- [ ] **${t.titulo}** — Responsável: ${t.responsavel} | Prazo: ${t.prazo || 'A definir'} | Prioridade: ${t.prioridade}`).join('\n') : '- Nenhuma tarefa registrada.'}

## Custos Previstos
${list(m.custos_previstos)}

## Próximos Passos
${list(m.proximos_passos)}
`;
}

export async function generateMeetingMinutes(params: {
  meetingId: string;
  projectName: string;
  participants: string[];
  durationSeconds: number;
  transcript: ChatTurnMessage[];
}): Promise<{ minutes: StructuredMinutes; markdown: string }> {
  const nowStr = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const mins = Math.max(1, Math.round(params.durationSeconds / 60));
  const duracao = `${mins} min`;

  const fallback: StructuredMinutes = {
    data: nowStr,
    duracao,
    participantes: params.participants,
    projeto: params.projectName,
    objetivos: ['Alinhamento estratégico e técnico do projeto'],
    resumo_discussao:
      params.transcript.length > 0
        ? `Reunião com ${params.transcript.length} interações registradas sobre ${params.projectName}. Revise e edite antes de consolidar.`
        : 'Reunião encerrada sem falas registradas.',
    propostas_estrategista: params.transcript
      .filter((t) => t.speaker === 'estrategista')
      .slice(0, 5)
      .map((t) => t.content.slice(0, 200)),
    propostas_tecnico: params.transcript
      .filter((t) => t.speaker === 'tecnico')
      .slice(0, 5)
      .map((t) => t.content.slice(0, 200)),
    pontos_concordancia: [],
    divergencias: [],
    decisoes_aprovadas: [],
    decisoes_pendentes: [],
    tarefas: [],
    custos_previstos: [],
    proximos_passos: ['Revisar ata e aprovar registros para memória permanente.'],
    memorias_sugeridas: [],
  };

  if (params.transcript.length === 0 || !config.geminiApiKey) {
    return { minutes: fallback, markdown: renderMinutesMarkdown(fallback) };
  }

  const transcriptText = params.transcript
    .map((t) => `[${t.speaker.toUpperCase()}]: ${t.content}`)
    .join('\n');

  const prompt = `Analise a transcrição da reunião abaixo sobre o projeto "${params.projectName}" e retorne EXCLUSIVAMENTE um JSON válido no formato:
{
  "objetivos": ["..."],
  "resumo_discussao": "...",
  "propostas_estrategista": ["..."],
  "propostas_tecnico": ["..."],
  "pontos_concordancia": ["..."],
  "divergencias": ["..."],
  "decisoes_aprovadas": [{"titulo":"...","descricao":"..."}],
  "decisoes_pendentes": [{"titulo":"...","descricao":"..."}],
  "tarefas": [{"titulo":"...","responsavel":"...","prazo":"...","prioridade":"medium"}],
  "custos_previstos": ["..."],
  "proximos_passos": ["..."],
  "memorias_sugeridas": [{"categoria":"decisoes","titulo":"...","conteudo":"...","tipo":"suggestion"}]
}
Regras: não invente fatos ausentes; só coloque em decisoes_aprovadas o que o Usuário aprovou explicitamente.

TRANSCRIÇÃO:
${transcriptText.slice(-14000)}`;

  try {
    const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
    const res = await ai.models.generateContent({
      model: config.geminiTextModel,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { responseMimeType: 'application/json', temperature: 0.2 },
    });
    const raw = res.text || '';
    const inTok = res.usageMetadata?.promptTokenCount || 0;
    const outTok = res.usageMetadata?.candidatesTokenCount || 0;
    await logApiUsage({
      meetingId: params.meetingId,
      provider: 'gemini',
      model: config.geminiTextModel,
      modality: 'text',
      inputTokens: inTok,
      outputTokens: outTok,
      estimatedCostUsd: estimateCostUsd(config.geminiTextModel, inTok, outTok),
    });

    if (raw) {
      const parsed = JSON.parse(raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim()) as Partial<StructuredMinutes>;
      const merged: StructuredMinutes = {
        ...fallback,
        ...parsed,
        data: nowStr,
        duracao,
        participantes: params.participants,
        projeto: params.projectName,
      };
      return { minutes: merged, markdown: renderMinutesMarkdown(merged) };
    }
  } catch {
    // Fallback estruturado sem erro fatal
  }

  return { minutes: fallback, markdown: renderMinutesMarkdown(fallback) };
}

export async function archiveMinutesToLocalDriveMirror(params: {
  projectName: string;
  meetingId: string;
  markdown: string;
}): Promise<string | null> {
  try {
    const slug = params.projectName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .toLowerCase();
    const stamp = new Date().toISOString().slice(0, 10);
    const dir = path.join(config.driveMirrorDir, 'Memória Compartilhada IA', '03 - Atas Gerais');
    await fs.mkdir(dir, { recursive: true });
    const filePath = path.join(dir, `${stamp}_${slug}_${params.meetingId.slice(0, 8)}.md`);
    await fs.writeFile(filePath, params.markdown, 'utf-8');
    return filePath;
  } catch {
    return null;
  }
}

export async function notifyN8nMinutesWebhook(payload: Record<string, unknown>): Promise<boolean> {
  if (!config.n8nMinutesWebhookUrl) return false;
  try {
    const res = await fetch(config.n8nMinutesWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
