import type { AiRole } from '../types';

/**
 * Motor de Áudio da Sala de Reunião:
 * 1. Reproduz PCM16 24kHz nativo (OpenAI Realtime + Gemini Live) com controle de volume individual (GainNode)
 *    e cancelamento instantâneo da fila de reprodução (barge-in < 20ms).
 * 2. Fallback Web Speech API (TTS com vozes distintas por IA + STT PT-BR contínuo com trava anti-microfonia).
 * 3. Captura de microfone PCM16 16kHz com echoCancellation + noiseSuppression + autoGainControl.
 */
export class VoiceEngine {
  private audioCtx: AudioContext | null = null;
  private gains: Record<AiRole, GainNode | null> = { estrategista: null, tecnico: null };
  private volumes: Record<AiRole, number> = { estrategista: 0.9, tecnico: 0.9 };
  private nextStartTime = 0;
  private activeSources: AudioBufferSourceNode[] = [];

  private recognition: {
    start: () => void;
    stop: () => void;
    abort: () => void;
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
    onerror: ((ev: { error: string }) => void) | null;
    onend: (() => void) | null;
  } | null = null;
  private sttRunning = false;
  private isAiSpeakingTts = false;

  private micStream: MediaStream | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micCtx: AudioContext | null = null;

  public unlockAudio(): void {
    this.ensureAudioCtx();
  }

  private ensureAudioCtx(): AudioContext {
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext({ sampleRate: 24000 });
      this.gains.estrategista = this.audioCtx.createGain();
      this.gains.estrategista.gain.value = this.volumes.estrategista;
      this.gains.estrategista.connect(this.audioCtx.destination);

      this.gains.tecnico = this.audioCtx.createGain();
      this.gains.tecnico.gain.value = this.volumes.tecnico;
      this.gains.tecnico.connect(this.audioCtx.destination);
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  public setVolume(role: AiRole, value: number): void {
    const clamped = Math.max(0, Math.min(1, value));
    this.volumes[role] = clamped;
    const g = this.gains[role];
    if (g) g.gain.value = clamped;
  }

  public playPcm24kChunk(role: AiRole, base64Pcm: string): void {
    const ctx = this.ensureAudioCtx();
    const raw = atob(base64Pcm);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);

    const view = new DataView(bytes.buffer);
    const sampleCount = Math.floor(bytes.byteLength / 2);
    const float32 = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      float32[i] = view.getInt16(i * 2, true) / 32768;
    }

    const buffer = ctx.createBuffer(1, sampleCount, 24000);
    buffer.copyToChannel(float32, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gains[role] || ctx.destination);

    const now = ctx.currentTime;
    // Pequeno buffer de 60ms no primeiro chunk evita estalos/cortes na primeira sílaba
    const startAt = this.nextStartTime < now ? now + 0.06 : this.nextStartTime;
    src.start(startAt);
    this.nextStartTime = startAt + buffer.duration;
    this.activeSources.push(src);
    src.onended = () => {
      this.activeSources = this.activeSources.filter((s) => s !== src);
    };
  }

  public clearAllAudio(): void {
    for (const s of this.activeSources) {
      try {
        s.stop();
      } catch {
        // noop
      }
    }
    this.activeSources = [];
    this.nextStartTime = 0;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.isAiSpeakingTts = false;
  }

  /**
   * Vozes distintas por IA no modo Híbrido (Web Speech TTS PT-BR)
   */
  public speakBrowserTts(role: AiRole, text: string, onEnd?: () => void): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onEnd?.();
      return;
    }
    window.speechSynthesis.cancel();
    const clean = text.replace(/[*#`_]/g, '').trim();
    if (!clean) {
      onEnd?.();
      return;
    }

    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = 'pt-BR';
    utter.volume = this.volumes[role];
    utter.pitch = role === 'estrategista' ? 0.88 : 1.12;
    utter.rate = role === 'estrategista' ? 1.04 : 1.08;

    const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('pt'));
    if (voices.length >= 2) {
      utter.voice = role === 'estrategista' ? voices[0] : voices[1];
    } else if (voices.length === 1) {
      utter.voice = voices[0];
    }

    this.isAiSpeakingTts = true;
    utter.onend = () => {
      this.isAiSpeakingTts = false;
      onEnd?.();
    };
    utter.onerror = () => {
      this.isAiSpeakingTts = false;
      onEnd?.();
    };
    window.speechSynthesis.speak(utter);
  }

  public isSpeechRecognitionSupported(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as Record<string, unknown>;
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }

  public startBrowserStt(
    onInterim: (text: string) => void,
    onFinal: (text: string) => void,
    onError: (msg: string) => void
  ): boolean {
    const w = window as unknown as Record<string, new () => NonNullable<VoiceEngine['recognition']>>;
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      onError('Reconhecimento de voz do navegador não suportado neste browser (use Chrome/Edge).');
      return false;
    }

    this.stopBrowserStt();
    const rec = new SpeechRec();
    rec.lang = 'pt-BR';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (ev) => {
      // Proteção anti-microfonia: ignora retorno de áudio enquanto TTS do navegador está falando
      if (this.isAiSpeakingTts) return;
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const transcript = res[0]?.transcript || '';
        if (res.isFinal) {
          onInterim('');
          if (transcript.trim()) onFinal(transcript.trim());
        } else {
          interim += transcript;
        }
      }
      if (interim) onInterim(interim);
    };

    rec.onerror = (ev) => {
      if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        onError(`Microfone: ${ev.error}`);
      }
    };

    rec.onend = () => {
      if (this.sttRunning) {
        try {
          rec.start();
        } catch {
          this.sttRunning = false;
        }
      }
    };

    this.recognition = rec;
    this.sttRunning = true;
    try {
      rec.start();
      return true;
    } catch {
      this.sttRunning = false;
      return false;
    }
  }

  public stopBrowserStt(): void {
    this.sttRunning = false;
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // noop
      }
      this.recognition = null;
    }
  }

  public async startPcmMicStream(onChunkBase64: (b64: string) => void): Promise<boolean> {
    try {
      this.stopPcmMicStream();
      this.ensureAudioCtx();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      this.micStream = stream;
      const ctx = new AudioContext();
      this.micCtx = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const inputRate = ctx.sampleRate;
      const targetRate = 16000;

      processor.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        let samples = input;
        if (inputRate !== targetRate) {
          const ratio = inputRate / targetRate;
          const outLen = Math.floor(input.length / ratio);
          const down = new Float32Array(outLen);
          for (let i = 0; i < outLen; i++) {
            const pos = i * ratio;
            const idx = Math.floor(pos);
            const frac = pos - idx;
            const a = input[idx] ?? 0;
            const b = input[Math.min(idx + 1, input.length - 1)] ?? a;
            down[i] = a + (b - a) * frac;
          }
          samples = down;
        }
        const pcm16 = new Int16Array(samples.length);
        for (let i = 0; i < samples.length; i++) {
          const s = Math.max(-1, Math.min(1, samples[i]));
          pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        const bytes = new Uint8Array(pcm16.buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
        onChunkBase64(btoa(binary));
      };
      source.connect(processor);
      // Conecta a um nó silencioso para manter o ScriptProcessor ativo sem eco local
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.micProcessor = processor;
      return true;
    } catch {
      return false;
    }
  }

  public stopPcmMicStream(): void {
    if (this.micProcessor) {
      this.micProcessor.disconnect();
      this.micProcessor = null;
    }
    if (this.micCtx) {
      void this.micCtx.close();
      this.micCtx = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }
}
