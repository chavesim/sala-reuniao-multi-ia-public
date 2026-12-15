import { createHash, createPublicKey, randomBytes, randomUUID, type JsonWebKey } from 'node:crypto';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const redirectUri = 'http://127.0.0.1:4000/auth/chatgpt/callback';
const planScope = 'chatgpt.tokens.use.direct';
const directory = process.env.CHATGPT_STATE_DIR || '/app/chatgpt-state';
const registrationFile = path.join(directory, 'registration.json');
const registrationSchema = z.object({
  host: z.string(),
  owner: z.string().optional(),
  client: z.string().optional(),
  subject: z.string().optional(),
});
type Registration = z.infer<typeof registrationSchema>;
const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().optional(),
  expires_in: z.number().positive(),
  scope: z.string().optional(),
  token_type: z.string().refine((value) => value.toLowerCase() === 'bearer'),
});
type Session = { owner: string; client: string; access: string; refresh?: string; expires: number };
let registrationLoad: Promise<Registration> | undefined;
let pending: { owner: string; verifier: string; nonce: string; state: string; expires: number; registration: Registration } | undefined;
let exchanging = false;
let session: Session | undefined;
let refreshing: Promise<Session> | undefined;

async function saveRegistration(registration: Registration) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = registrationFile + '.tmp';
  await writeFile(temporary, JSON.stringify(registration), { mode: 0o600 });
  await rename(temporary, registrationFile);
}

function getRegistration() {
  registrationLoad ??= (async () => {
    try {
      return registrationSchema.parse(JSON.parse(await readFile(registrationFile, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const registration = { host: 'urn:uuid:' + randomUUID() };
      await saveRegistration(registration);
      return registration;
    }
  })().catch((error) => {
    registrationLoad = undefined;
    throw error;
  });
  return registrationLoad;
}

export async function startChatGptSignIn(owner: string) {
  const registration = await getRegistration();
  if (exchanging) throw new Error('Aguarde a conclusão da conexão atual.');
  const verifier = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const client = registration.owner === owner ? registration.client : undefined;
  pending = { owner, verifier, nonce, state, expires: Date.now() + 600_000, registration };
  const url = new URL('/api/accounts/authorize', issuer);
  url.search = new URLSearchParams({
    client_id: client || 'dynamic_agent_client',
    ...(client ? {} : { agent_name_hint: 'Sala de Reunião Multi-IA' }),
    ext_agent_host_id: registration.host,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: 'openid profile email offline_access resource.invoke ' + planScope,
    resource,
    state,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }).toString();
  return url.toString();
}

async function exchange(params: Record<string, string>) {
  const response = await fetch(issuer + '/api/accounts/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ resource, ...params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('A OpenAI recusou a conexão. Autorize a sala novamente.');
  return tokenSchema.parse(await response.json());
}

export async function completeChatGptSignIn(query: URLSearchParams) {
  const attempt = pending;
  if (!attempt || attempt.expires < Date.now() || query.get('state') !== attempt.state) return false;
  pending = undefined;
  if (query.has('error') || exchanging) return false;
  const code = query.get('code');
  const registeredClient = attempt.registration.owner === attempt.owner ? attempt.registration.client : undefined;
  const client = query.get('client_id') || registeredClient;
  if (!code || !client || !/^oaiapp_[\w-]+$/.test(client) || (registeredClient && registeredClient !== client)) return false;
  exchanging = true;
  try {
    const tokens = await exchange({
      grant_type: 'authorization_code', client_id: client, code,
      code_verifier: attempt.verifier, redirect_uri: redirectUri,
    });
    if (!tokens.id_token || !tokens.scope?.split(/\s+/).includes(planScope)) return false;
    const header = jwt.decode(tokens.id_token, { complete: true })?.header;
    if (!header?.kid || header.alg !== 'RS256') return false;
    const response = await fetch(issuer + '/.well-known/jwks.json', { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return false;
    const { keys } = await response.json() as { keys: (JsonWebKey & { kid: string })[] };
    const jwk = keys.find((key) => key.kid === header.kid && key.kty === 'RSA');
    if (!jwk) return false;
    const identity = jwt.verify(tokens.id_token, createPublicKey({ key: jwk, format: 'jwk' }), {
      algorithms: ['RS256'], issuer, audience: client, clockTolerance: 5,
    });
    if (typeof identity === 'string' || !identity.sub || !identity.exp || !identity.iat || identity.nonce !== attempt.nonce) return false;
    if (registeredClient && attempt.registration.subject !== identity.sub) return false;
    const registration = { host: attempt.registration.host, owner: attempt.owner, client, subject: identity.sub };
    await saveRegistration(registration);
    registrationLoad = Promise.resolve(registration);
    session = { owner: attempt.owner, client, access: tokens.access_token, refresh: tokens.refresh_token,
      expires: Date.now() + tokens.expires_in * 1000 };
    return true;
  } finally {
    exchanging = false;
  }
}

export function chatGptConnected(owner: string) {
  return session?.owner === owner && (session.expires > Date.now() || Boolean(session.refresh));
}

async function accessToken(owner: string) {
  const current = session;
  if (!current || current.owner !== owner) throw new Error('Conecte o ChatGPT na sala.');
  if (current.expires > Date.now() + 30_000) return current.access;
  if (!current.refresh) throw new Error('Reconecte o ChatGPT na sala.');
  refreshing ??= exchange({ grant_type: 'refresh_token', client_id: current.client, refresh_token: current.refresh })
    .then((tokens) => {
      if (tokens.scope && !tokens.scope.split(/\s+/).includes(planScope)) {
        if (session === current) session = undefined;
        throw new Error('Autorize novamente o uso do seu plano ChatGPT.');
      }
      const renewed = { ...current, access: tokens.access_token, refresh: tokens.refresh_token || current.refresh,
        expires: Date.now() + tokens.expires_in * 1000 };
      if (session === current) session = renewed;
      return renewed;
    }).finally(() => { refreshing = undefined; });
  const renewed = await refreshing;
  if (session !== renewed || renewed.owner !== owner) throw new Error('A conexão do ChatGPT mudou. Tente de novo.');
  return renewed.access;
}

export async function askChatGptArchitect(owner: string, instructions: string, context: string, signal: AbortSignal) {
  const authorization = 'Bearer ' + await accessToken(owner);
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  const modelsResponse = await fetch(resource + '/models', { headers: { authorization }, signal: timeout });
  if (!modelsResponse.ok) throw new Error('Não foi possível consultar os modelos do seu plano ChatGPT.');
  const catalog = await modelsResponse.json() as { models: { visibility: string; slug: string }[] };
  const model = catalog.models.find((item) => item.visibility === 'list' && item.slug.startsWith('gpt-'));
  if (!model) throw new Error('Seu plano não disponibilizou um modelo GPT para a sala.');
  const response = await fetch(resource + '/responses', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ model: model.slug, instructions, input: [{ role: 'user', content: context }], store: false, stream: true }),
    signal: timeout,
  });
  if (response.status === 429) throw new Error('Limite do plano ChatGPT atingido. Consulte Configurações → Uso no ChatGPT.');
  if (!response.ok || !response.body) throw new Error('O ChatGPT não aceitou a solicitação pelo plano.');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let answer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trimEnd();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
        const event = JSON.parse(line.slice(6));
        if (event.type === 'response.output_text.delta') answer += event.delta;
        if (event.type === 'response.completed' && answer.trim()) return answer.trim();
        if (event.type === 'response.failed' || event.type === 'response.incomplete' || event.type === 'error') {
          if (event.response?.error?.code === 'subscription_sharing_usage_limit_exceeded') {
            throw new Error('Limite do plano ChatGPT atingido. Consulte Configurações → Uso no ChatGPT.');
          }
          throw new Error('O plano ChatGPT não concluiu a resposta.');
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new Error('O ChatGPT encerrou o turno sem uma resposta completa.');
}
