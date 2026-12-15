import dotenv from 'dotenv';
dotenv.config();

function required(name: string, min: number): string {
  const value = process.env[name]?.trim();
  if (!value || value.length < min) throw new Error("Configure " + name + " antes de iniciar.");
  return value;
}


export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl:
    required("DATABASE_URL", 1),
  jwtSecret:
    required("JWT_SECRET", 24),
  adminEmail: process.env.APP_ADMIN_EMAIL || 'admin@local.dev',
  adminPassword: required("APP_ADMIN_PASSWORD", 12),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiTextModel: process.env.GEMINI_TEXT_MODEL || 'gemini-3.5-flash-lite',
  geminiLiveModel: process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live',
  geminiStrategistVoice: process.env.GEMINI_STRATEGIST_VOICE || 'Fenrir',
  geminiTechVoice: process.env.GEMINI_TECH_VOICE || 'Aoede',
  monthlyBudgetLimitUsd: Number(process.env.MONTHLY_BUDGET_LIMIT_USD || 20),
  debateMaxRounds: Math.max(1, Number(process.env.DEBATE_MAX_ROUNDS || 2)),
  n8nMinutesWebhookUrl: (process.env.N8N_MINUTES_WEBHOOK_URL || '').trim(),
  driveMirrorDir: process.env.DRIVE_MIRROR_DIR || '/app/memoria-drive-seed',
};

export const MODEL_RATES_USD_PER_1M: Record<string, { in: number; out: number }> = {
  'gemini-3.5-flash-lite': { in: 0.1, out: 0.4 },
  'gemini-3.8-live': { in: 1.5, out: 6.0 },
};

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const rate = MODEL_RATES_USD_PER_1M[model] || { in: 0.5, out: 2.0 };
  const cost = (inputTokens / 1_000_000) * rate.in + (outputTokens / 1_000_000) * rate.out;
  return Number(cost.toFixed(6));
}
