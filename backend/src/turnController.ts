import type { AiRole } from './ai/prompts.js';

export type MeetingMode = 'three_way' | 'solo_estrategista' | 'solo_tecnico';
export type SpeakerState = 'none' | 'user' | 'estrategista' | 'tecnico';

export interface ParsedCommand {
  kind:
    | 'address_single'
    | 'address_both'
    | 'start_debate'
    | 'save_memory'
    | 'end_meeting'
    | 'change_topic'
    | 'disagree_decision'
    | 'normal';
  target?: AiRole;
  maxRounds?: number;
  extractedNote?: string;
}

export function parsePortugueseCommand(rawText: string, defaultDebateRounds = 2): ParsedCommand {
  const text = rawText.trim();
  const low = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (/(encerr(em|ar|a)\s+(a\s+)?reuniao|ger(em|ar|a)\s+(a\s+)?ata|finaliz(em|ar)\s+(a\s+)?reuniao)/.test(low)) {
    return { kind: 'end_meeting' };
  }

  if (/(salv(em|ar|a)\s+(essa|esta|isso|a)?\s*(informacao|decisao|regra|nota)?\s*(na\s+)?memoria|registr(em|ar)\s+na\s+memoria)/.test(low)) {
    return { kind: 'save_memory', extractedNote: text };
  }

  if (/(debat(am|er|e)\s|fa(cam|zer)\s+um\s+debate|discutam\s+entre\s+voces)/.test(low)) {
    const extraMatch = low.match(/(\d+)\s+rodada/);
    const requested = extraMatch ? Math.min(5, Math.max(1, Number(extraMatch[1]))) : defaultDebateRounds;
    return { kind: 'start_debate', maxRounds: requested };
  }

  if (/(voces\s+dois|os\s+dois|ambos|cada\s+um\s+de\s+voces)/.test(low)) {
    return { kind: 'address_both' };
  }

  const mentionsStrategist = /\b(estrategico|estrategista|comercial|fenrir|negocios)\b/.test(low);
  const mentionsTech = /\b(tecnico|arquiteto|arquitetura|engenharia|aoede|contraponto)\b/.test(low);

  if (/^\s*(tecnico|arquiteto|arquitetura|aoede)\b/.test(low) || (mentionsTech && !mentionsStrategist)) {
    return { kind: 'address_single', target: 'tecnico' };
  }
  if (/^\s*(estrategico|estrategista|comercial|fenrir)\b/.test(low) || (mentionsStrategist && !mentionsTech)) {
    return { kind: 'address_single', target: 'estrategista' };
  }

  if (/(vamos\s+mudar\s+de\s+assunto|muda(r|ndo)\s+de\s+assunto)/.test(low)) {
    return { kind: 'change_topic' };
  }

  if (/(discordo\s+dessa\s+decisao|nao\s+concordo\s+com\s+essa\s+decisao)/.test(low)) {
    return { kind: 'disagree_decision' };
  }

  return { kind: 'normal' };
}

export class TurnController {
  public activeSpeaker: SpeakerState = 'none';
  public mode: MeetingMode = 'three_way';
  public muted: Record<AiRole, boolean> = { estrategista: false, tecnico: false };
  public debateRound = 0;
  public debateMaxRounds: number;
  public isDebating = false;
  private abortController: AbortController | null = null;
  private lastAiSpeaker: AiRole = 'tecnico';

  constructor(debateMaxRounds = 2) {
    this.debateMaxRounds = debateMaxRounds;
  }

  public getEnabledParticipants(): AiRole[] {
    const base: AiRole[] =
      this.mode === 'solo_estrategista'
        ? ['estrategista']
        : this.mode === 'solo_tecnico'
          ? ['tecnico']
          : ['estrategista', 'tecnico'];
    return base.filter((p) => !this.muted[p]);
  }

  public resolveSpeakerQueue(cmd: ParsedCommand): AiRole[] {
    const enabled = this.getEnabledParticipants();
    if (enabled.length === 0) return [];

    if (cmd.kind === 'address_single' && cmd.target) {
      return enabled.includes(cmd.target) ? [cmd.target] : [];
    }

    if (cmd.kind === 'address_both' || cmd.kind === 'disagree_decision') {
      return enabled;
    }

    if (cmd.kind === 'start_debate') {
      if (enabled.length < 2) return enabled;
      const rounds = Math.min(5, Math.max(1, cmd.maxRounds || this.debateMaxRounds));
      const queue: AiRole[] = [];
      for (let r = 0; r < rounds; r++) {
        queue.push('estrategista', 'tecnico');
      }
      return queue;
    }

    if (cmd.kind === 'change_topic') {
      return [enabled[0]];
    }

    if (enabled.length === 1) return [enabled[0]];
    const next: AiRole = this.lastAiSpeaker === 'estrategista' ? 'tecnico' : 'estrategista';
    return [next];
  }

  public beginTurn(speaker: AiRole): AbortSignal {
    this.interrupt();
    this.activeSpeaker = speaker;
    this.lastAiSpeaker = speaker;
    this.abortController = new AbortController();
    return this.abortController.signal;
  }

  public endTurn(speaker: AiRole): void {
    if (this.activeSpeaker === speaker) {
      this.activeSpeaker = 'none';
      this.abortController = null;
    }
  }

  public interrupt(): boolean {
    const wasSpeaking = this.activeSpeaker === 'estrategista' || this.activeSpeaker === 'tecnico' || this.isDebating;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.isDebating = false;
    this.debateRound = 0;
    this.activeSpeaker = 'none';
    return wasSpeaking;
  }
}
