import { GoogleGenAI } from '@google/genai';
import { config, estimateCostUsd } from '../config.js';
import { logApiUsage } from '../db.js';
import type { AiRole } from './prompts.js';

export interface RealtimeBridgeEvents {
  onSpeakingStart: (speaker: AiRole) => void;
  onAudioDelta: (speaker: AiRole, pcm24kBase64: string) => void;
  onTranscriptDelta: (speaker: AiRole, text: string, final: boolean) => void;
  onUserTranscript: (text: string) => void;
  onInterrupted: (speaker: AiRole) => void;
  onTurnComplete: (speaker: AiRole, fullText: string) => void;
  onError: (speaker: AiRole, message: string) => void;
}

type GeminiLiveSession = Awaited<ReturnType<GoogleGenAI['live']['connect']>>;

/**
 * Gerencia DUAS sessões independentes do Gemini 3.8 Live com vozes nativas distintas (24kHz):
 * - estrategista: Consultor Estratégico/Comercial (voz padrão Fenrir)
 * - tecnico: Consultor Técnico/Contrapontos (voz padrão Aoede)
 */
export class RealtimeVoiceBridge {
  private meetingId: string;
  private events: RealtimeBridgeEvents;
  private sessions: Record<AiRole, GeminiLiveSession | null> = { estrategista: null, tecnico: null };
  private prompts: Record<AiRole, string> = { estrategista: '', tecnico: '' };
  private voices: Record<AiRole, string> = {
    estrategista: config.geminiStrategistVoice,
    tecnico: config.geminiTechVoice,
  };
  private textBuffers: Record<AiRole, string> = { estrategista: '', tecnico: '' };
  private userTextBuffer = '';
  private activeRealtimeSpeaker: AiRole | null = null;

  constructor(meetingId: string, events: RealtimeBridgeEvents) {
    this.meetingId = meetingId;
    this.events = events;
  }

  public isProviderReady(role: AiRole): boolean {
    return Boolean(this.sessions[role]);
  }

  public async connectConsultant(role: AiRole, systemPrompt: string, voiceName?: string): Promise<boolean> {
    this.prompts[role] = systemPrompt;
    if (voiceName) this.voices[role] = voiceName;
    if (!config.geminiApiKey) return false;
    this.closeConsultant(role);

    try {
      const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
      const session = await ai.live.connect({
        model: config.geminiLiveModel,
        config: {
          responseModalities: ['AUDIO' as unknown as never],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: this.voices[role] },
            },
          },
          systemInstruction: { parts: [{ text: systemPrompt }] },
          outputAudioTranscription: {},
          inputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {},
          onmessage: (msg) => {
            const sc = (msg as unknown as {
              serverContent?: {
                modelTurn?: { parts?: Array<{ inlineData?: { data?: string }; text?: string }> };
                outputTranscription?: { text?: string };
                inputTranscription?: { text?: string };
                turnComplete?: boolean;
                interrupted?: boolean;
              };
            }).serverContent;
            if (!sc) return;

            if (sc.inputTranscription?.text) {
              this.userTextBuffer += sc.inputTranscription.text;
            }

            if (sc.interrupted) {
              if (this.activeRealtimeSpeaker === role) this.activeRealtimeSpeaker = null;
              this.textBuffers[role] = '';
              this.events.onInterrupted(role);
              return;
            }

            if (sc.modelTurn?.parts) {
              if (this.userTextBuffer.trim()) {
                const userSpoke = this.userTextBuffer.trim();
                this.userTextBuffer = '';
                this.events.onUserTranscript(userSpoke);
                const other: AiRole = role === 'estrategista' ? 'tecnico' : 'estrategista';
                this.injectContext(other, 'Proprietário', userSpoke);
              }
              for (const part of sc.modelTurn.parts) {
                if (part.inlineData?.data) {
                  if (this.activeRealtimeSpeaker !== role) {
                    this.activeRealtimeSpeaker = role;
                    this.events.onSpeakingStart(role);
                  }
                  this.events.onAudioDelta(role, part.inlineData.data);
                }
              }
            }

            if (sc.outputTranscription?.text) {
              this.textBuffers[role] += sc.outputTranscription.text;
              this.events.onTranscriptDelta(role, sc.outputTranscription.text, false);
            }

            if (sc.turnComplete) {
              const full = this.textBuffers[role].trim();
              this.textBuffers[role] = '';
              const wasActive = this.activeRealtimeSpeaker === role || Boolean(full);
              if (this.activeRealtimeSpeaker === role) this.activeRealtimeSpeaker = null;
              if (wasActive) {
                const outTok = Math.max(200, Math.round(full.length * 1.5));
                void logApiUsage({
                  meetingId: this.meetingId,
                  provider: 'gemini',
                  model: config.geminiLiveModel,
                  modality: 'audio_realtime',
                  inputTokens: 400,
                  outputTokens: outTok,
                  estimatedCostUsd: estimateCostUsd(config.geminiLiveModel, 400, outTok),
                });
                this.events.onTurnComplete(role, full);
              }
            }
          },
          onerror: (err: unknown) => {
            this.events.onError(role, err instanceof Error ? err.message : 'Erro na Gemini Live API');
          },
          onclose: () => {
            this.sessions[role] = null;
          },
        },
      });
      this.sessions[role] = session;
      return true;
    } catch (err) {
      this.events.onError(role, err instanceof Error ? err.message : 'Falha ao conectar Gemini Live API');
      return false;
    }
  }

  public async ensureConnected(role: AiRole): Promise<boolean> {
    if (this.sessions[role]) return true;
    if (this.prompts[role]) {
      return this.connectConsultant(role, this.prompts[role], this.voices[role]);
    }
    return false;
  }

  public injectContext(target: AiRole, speakerLabel: string, text: string): void {
    const sess = this.sessions[target];
    if (!sess) return;
    try {
      sess.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: `[${speakerLabel}]: ${text}` }] }],
        turnComplete: false,
      });
    } catch {
      // noop
    }
  }

  public async triggerVoiceResponse(target: AiRole, promptText: string): Promise<boolean> {
    const ready = await this.ensureConnected(target);
    if (!ready || !this.sessions[target]) return false;

    this.activeRealtimeSpeaker = target;
    this.textBuffers[target] = '';
    this.sessions[target]!.sendRealtimeInput({ text: promptText });
    return true;
  }

  public pushUserAudioPcm16(target: AiRole, pcm16Base64: string): void {
    const sess = this.sessions[target];
    if (!sess) return;
    sess.sendRealtimeInput({
      audio: { data: pcm16Base64, mimeType: 'audio/pcm;rate=16000' },
    });
  }

  public endUserAudioStream(target: AiRole): void {
    const sess = this.sessions[target];
    if (!sess) return;
    try {
      sess.sendRealtimeInput({ audioStreamEnd: true });
    } catch {
      // noop
    }
  }

  public cancelActiveVoice(): void {
    if (this.activeRealtimeSpeaker) {
      const sess = this.sessions[this.activeRealtimeSpeaker];
      if (sess) {
        try {
          sess.sendClientContent({ turns: [], turnComplete: true });
        } catch {
          // noop
        }
      }
      this.textBuffers[this.activeRealtimeSpeaker] = '';
      this.activeRealtimeSpeaker = null;
    }
  }

  public closeConsultant(role: AiRole): void {
    const sess = this.sessions[role];
    if (sess) {
      try {
        sess.close();
      } catch {
        // noop
      }
      this.sessions[role] = null;
    }
  }

  public closeAll(): void {
    this.cancelActiveVoice();
    this.closeConsultant('estrategista');
    this.closeConsultant('tecnico');
  }
}
