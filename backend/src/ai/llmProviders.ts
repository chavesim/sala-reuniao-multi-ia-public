import { GoogleGenAI } from '@google/genai';
import { config, estimateCostUsd } from '../config.js';
import { getMonthlySpentUsd, logApiUsage } from '../db.js';
import { ROLE_LABELS, type AiRole } from './prompts.js';

export interface ChatTurnMessage {
  speaker: 'user' | 'estrategista' | 'tecnico' | 'system';
  content: string;
}

export interface LlmResult {
  text: string;
  provider: 'gemini';
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  simulated?: boolean;
}

function formatConversationForRole(
  role: AiRole,
  history: ChatTurnMessage[]
): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  return history.slice(-16).map((m) => {
    if (m.speaker === role) {
      return { role: 'model' as const, parts: [{ text: m.content }] };
    }
    const label =
      m.speaker === 'user'
        ? 'Proprietário (Usuário)'
        : m.speaker === 'estrategista'
          ? ROLE_LABELS.estrategista
          : m.speaker === 'tecnico'
            ? ROLE_LABELS.tecnico
            : 'Sistema';
    return { role: 'user' as const, parts: [{ text: `[${label}]: ${m.content}` }] };
  });
}

export async function generateAiTurn(params: {
  role: AiRole;
  meetingId: string | null;
  systemPrompt: string;
  history: ChatTurnMessage[];
  extraDirective?: string;
  signal?: AbortSignal;
}): Promise<LlmResult> {
  const spent = await getMonthlySpentUsd();
  if (spent >= config.monthlyBudgetLimitUsd) {
    return {
      text: `Limite mensal preventivo de orçamento atingido (US$ ${spent.toFixed(2)} / US$ ${config.monthlyBudgetLimitUsd.toFixed(2)}). Aumente MONTHLY_BUDGET_LIMIT_USD no .env para continuar.`,
      provider: 'gemini',
      model: 'budget-guard',
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      simulated: true,
    };
  }

  if (!config.geminiApiKey) {
    return {
      text: `[${ROLE_LABELS[params.role]} — Sem GEMINI_API_KEY]: Configure sua chave do Google AI Studio no .env ou no botão Chaves API para responder ao vivo.`,
      provider: 'gemini',
      model: config.geminiTextModel,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      simulated: true,
    };
  }

  const contents = formatConversationForRole(params.role, params.history);
  if (params.extraDirective) {
    contents.push({
      role: 'user',
      parts: [{ text: `[INSTRUÇÃO DA REUNIÃO]: ${params.extraDirective}` }],
    });
  }

  const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
  const response = await ai.models.generateContent({
    model: config.geminiTextModel,
    contents,
    config: {
      systemInstruction: params.systemPrompt,
      temperature: params.role === 'estrategista' ? 0.55 : 0.45,
      maxOutputTokens: 380,
      abortSignal: params.signal,
    },
  });

  const text = (response.text || '').trim() || 'Sem resposta do modelo Gemini.';
  const inputTokens = response.usageMetadata?.promptTokenCount || 0;
  const outputTokens = response.usageMetadata?.candidatesTokenCount || 0;
  const estimatedCostUsd = estimateCostUsd(config.geminiTextModel, inputTokens, outputTokens);

  await logApiUsage({
    meetingId: params.meetingId,
    provider: 'gemini',
    model: config.geminiTextModel,
    modality: 'text',
    inputTokens,
    outputTokens,
    estimatedCostUsd,
  });

  return { text, provider: 'gemini', model: config.geminiTextModel, inputTokens, outputTokens, estimatedCostUsd };
}
