import React, { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Hand,
  KeyRound,
  LogOut,
  Mic,
  MicOff,
  PhoneOff,
  Play,
  Send,
  ShieldCheck,
  Swords,
  Users,
} from 'lucide-react';
import { apiFetch, WS_URL } from './api';
import { VoiceEngine } from './audio/voiceEngine';
import { LoginScreen } from './components/LoginScreen';
import { MinutesReviewModal } from './components/MinutesReviewModal';
import { ParticipantCard } from './components/ParticipantCard';
import { SidePanels } from './components/SidePanels';
import type {
  AiRole,
  Decision,
  DocumentItem,
  HealthInfo,
  MeetingMode,
  MeetingRecord,
  MemoryItem,
  Project,
  RoomState,
  TaskItem,
  TranscriptEntry,
  VoiceMode,
} from './types';

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('sala_token'));
  const [userName, setUserName] = useState<string>(() => localStorage.getItem('sala_user') || 'Proprietário');

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [usage, setUsage] = useState<{
    monthlySpentUsd: number;
    monthlyLimitUsd: number;
    breakdown: Array<{ provider: string; model: string; modality: string; input_tokens: number; output_tokens: number; cost_usd: number; calls: number }>;
  } | null>(null);

  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('realtime');
  const [chatGptConnected, setChatGptConnected] = useState(false);
  const [useChatGptArchitect, setUseChatGptArchitect] = useState(false);
  const techLabel = useChatGptArchitect ? 'GPT Arquiteto' : 'Gemini Técnico';
  const [strategistVoice, setStrategistVoice] = useState<string>('Fenrir');
  const [techVoice, setTechVoice] = useState<string>('Aoede');
  const [micTarget, setMicTarget] = useState<AiRole>('estrategista');
  const [liveCaption, setLiveCaption] = useState<{ speaker: AiRole; text: string } | null>(null);
  const [recordingConsent, setRecordingConsent] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [interimSpeech, setInterimSpeech] = useState('');
  const [textInput, setTextInput] = useState('');
  const [volumes, setVolumes] = useState<Record<AiRole, number>>({ estrategista: 0.9, tecnico: 0.9 });
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [banner, setBanner] = useState<string>('');

  const [roomState, setRoomState] = useState<RoomState>({
    meetingId: null,
    projectId: null,
    projectName: 'Projeto Lucas',
    mode: 'three_way',
    voiceMode: 'realtime',
    activeSpeaker: 'none',
    muted: { estrategista: false, tecnico: false },
    isDebating: false,
    debateRound: 0,
    debateMaxRounds: 2,
    realtimeReady: { estrategista: false, tecnico: false },
  });

  const [reviewMinutes, setReviewMinutes] = useState<{
    meetingId: string;
    markdown: string;
    minutesJson: Record<string, unknown>;
  } | null>(null);
  const [keysModalOpen, setKeysModalOpen] = useState(false);
  const [geminiKeyInput, setGeminiKeyInput] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const voiceRef = useRef<VoiceEngine | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  if (!voiceRef.current) {
    voiceRef.current = new VoiceEngine();
  }

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript, interimSpeech, liveCaption]);

  const loadWorkspaceData = async (projId?: string) => {
    if (!token) return;
    const pid = projId ?? selectedProjectId;
    const q = pid ? `?projectId=${encodeURIComponent(pid)}` : '';
    const [h, pRes, mRes, dRes, tRes, docRes, mtRes, uRes] = await Promise.all([
      apiFetch<HealthInfo>('/api/health'),
      apiFetch<{ projects: Project[] }>('/api/projects', {}, token),
      apiFetch<{ items: MemoryItem[] }>(`/api/memory${q}`, {}, token),
      apiFetch<{ decisions: Decision[] }>(`/api/decisions${q}`, {}, token),
      apiFetch<{ tasks: TaskItem[] }>(`/api/tasks${q}`, {}, token),
      apiFetch<{ documents: DocumentItem[] }>(`/api/documents${q}`, {}, token),
      apiFetch<{ meetings: MeetingRecord[] }>(`/api/meetings${q}`, {}, token),
      apiFetch<NonNullable<typeof usage>>('/api/usage', {}, token),
    ]);
    setHealth(h);
    setProjects(pRes.projects);
    if (!pid && pRes.projects.length > 0) {
      setSelectedProjectId(pRes.projects[0].id);
    }
    setMemories(mRes.items);
    setDecisions(dRes.decisions);
    setTasks(tRes.tasks);
    setDocuments(docRes.documents);
    setMeetings(mtRes.meetings);
    setUsage(uRes);
  };

  useEffect(() => {
    if (token) {
      void loadWorkspaceData().catch((e) => setBanner(e.message));
      void apiFetch<{ connected: boolean }>('/api/chatgpt/status', {}, token).then(({ connected }) => {
        setChatGptConnected(connected);
        const url = new URL(window.location.href);
        const result = url.searchParams.get('chatgpt');
        if (!result) return;
        url.searchParams.delete('chatgpt');
        window.history.replaceState(null, '', url);
        if (result === 'connected' && connected) {
          setUseChatGptArchitect(true);
          setVoiceMode('hybrid');
          setBanner('Plano ChatGPT conectado. O GPT Arquiteto está selecionado.');
        } else {
          setBanner('O plano ChatGPT não foi autorizado. Tente conectar novamente.');
        }
      }).catch(() => setChatGptConnected(false));
    }
  }, [token]);

  useEffect(() => {
    if (token && selectedProjectId) {
      void loadWorkspaceData(selectedProjectId).catch(() => {});
    }
  }, [selectedProjectId]);

  const sendWs = (payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  };

  const startMeeting = async () => {
    if (!token) return;
    voiceRef.current?.unlockAudio();
    setBanner('');
    const proj = projects.find((p) => p.id === selectedProjectId);
    const created = await apiFetch<{ meeting: MeetingRecord }>(
      '/api/meetings',
      {
        method: 'POST',
        body: JSON.stringify({
          projectId: selectedProjectId || null,
          title: `Reunião — ${proj?.name || 'Geral'}`,
          mode: roomState.mode,
          voiceMode,
          recordingConsent,
          useChatGptArchitect,
        }),
      },
      token
    );
    const mid = created.meeting.id;
    setMeetingId(mid);
    setTranscript([
      {
        id: 'sys-start',
        speaker: 'system',
        content: `Reunião iniciada em ${proj?.name || 'Contexto Geral'} com Gemini Estratégico e ${techLabel}. Memória compartilhada carregada (${memories.length} registros).`,
        turn_type: 'command',
        created_at: new Date().toISOString(),
      },
    ]);

    wsRef.current?.close();
    const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'join_meeting',
          meetingId: mid,
          mode: roomState.mode,
          voiceMode,
          strategistVoice,
          techVoice,
        })
      );
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data) as Record<string, unknown>;
      if (msg.type === 'room_state') {
        setRoomState(msg as unknown as RoomState);
      } else if (msg.type === 'transcript') {
        setLiveCaption(null);
        setTranscript((prev) => [...prev, msg.entry as TranscriptEntry]);
      } else if (msg.type === 'transcript_delta') {
        const sp = msg.speaker as AiRole;
        const delta = String(msg.delta || '');
        if (delta) {
          setLiveCaption((prev) => (prev && prev.speaker === sp ? { speaker: sp, text: prev.text + delta } : { speaker: sp, text: delta }));
        }
      } else if (msg.type === 'audio_delta') {
        voiceRef.current?.playPcm24kChunk(msg.speaker as AiRole, String(msg.pcm24kBase64 || ''));
      } else if (msg.type === 'audio_clear') {
        setLiveCaption(null);
        voiceRef.current?.clearAllAudio();
      } else if (msg.type === 'ai_speak_text') {
        if (voiceMode === 'hybrid') {
          voiceRef.current?.speakBrowserTts(msg.speaker as AiRole, String(msg.text || ''));
        }
        void loadWorkspaceData(selectedProjectId);
      } else if (msg.type === 'memory_updated') {
        void loadWorkspaceData(selectedProjectId);
      } else if (msg.type === 'trigger_end_meeting') {
        void endMeetingAndGenerateMinutes(mid);
      } else if (msg.type === 'warning') {
        setBanner(String(msg.message || ''));
      }
    };
  };

  const resolveMicTarget = (): AiRole => {
    if (roomState.mode === 'solo_estrategista') return 'estrategista';
    if (roomState.mode === 'solo_tecnico') return 'tecnico';
    return micTarget;
  };

  const stopMic = () => {
    if (micOn && voiceMode === 'realtime') {
      sendWs({ type: 'audio_stream_end', target: resolveMicTarget() });
    }
    voiceRef.current?.stopBrowserStt();
    voiceRef.current?.stopPcmMicStream();
    setMicOn(false);
    setInterimSpeech('');
  };

  const toggleMic = async () => {
    if (!meetingId) {
      setBanner('Inicie a reunião primeiro para ativar o microfone.');
      return;
    }
    if (micOn) {
      stopMic();
      return;
    }

    setBanner('');
    const target = resolveMicTarget();
    if (voiceMode === 'realtime' && (roomState.realtimeReady.estrategista || roomState.realtimeReady.tecnico)) {
      const ok = await voiceRef.current!.startPcmMicStream((b64) => {
        sendWs({ type: 'audio_chunk', pcm16Base64: b64, target });
      });
      if (ok) {
        setMicOn(true);
        return;
      }
    }

    const started = voiceRef.current!.startBrowserStt(
      (interim) => setInterimSpeech(interim),
      (finalText) => {
        sendWs({ type: 'user_utterance', text: finalText });
      },
      (err) => setBanner(err)
    );
    setMicOn(started);
  };

  const sendUtterance = (text: string, target?: AiRole | 'both') => {
    const clean = text.trim();
    if (!clean || !meetingId) return;
    voiceRef.current?.clearAllAudio();
    sendWs({ type: 'user_utterance', text: clean, target });
    setTextInput('');
  };

  const handleInterrupt = () => {
    voiceRef.current?.clearAllAudio();
    sendWs({ type: 'interrupt' });
  };

  const handleRequestFloor = () => {
    voiceRef.current?.clearAllAudio();
    sendWs({ type: 'request_floor' });
  };

  const handleStartDebate = () => {
    if (!meetingId) return;
    const topic = textInput.trim() || 'A proposta mais recente discutida nesta reunião';
    voiceRef.current?.clearAllAudio();
    sendWs({ type: 'start_debate', topic, rounds: 2 });
    setTextInput('');
  };

  const endMeetingAndGenerateMinutes = async (overrideId?: string) => {
    const id = overrideId || meetingId;
    if (!id || !token) return;
    stopMic();
    voiceRef.current?.clearAllAudio();
    wsRef.current?.close();
    wsRef.current = null;

    const res = await apiFetch<{ meetingId: string; minutes: Record<string, unknown>; markdown: string }>(
      `/api/meetings/${id}/end`,
      { method: 'POST' },
      token
    );
    setMeetingId(null);
    setReviewMinutes({ meetingId: res.meetingId, markdown: res.markdown, minutesJson: res.minutes });
    await loadWorkspaceData(selectedProjectId);
  };

  const handleModeToggle = (target: AiRole) => {
    const soloMode: MeetingMode = target === 'estrategista' ? 'solo_estrategista' : 'solo_tecnico';
    const nextMode: MeetingMode = roomState.mode === soloMode ? 'three_way' : soloMode;
    setRoomState((prev) => ({ ...prev, mode: nextMode }));
    sendWs({ type: 'update_controls', mode: nextMode });
  };

  const handleMuteToggle = (target: AiRole) => {
    const nextMuted = !roomState.muted[target];
    setRoomState((prev) => ({ ...prev, muted: { ...prev.muted, [target]: nextMuted } }));
    sendWs({
      type: 'update_controls',
      muteEstrategista: target === 'estrategista' ? nextMuted : roomState.muted.estrategista,
      muteTecnico: target === 'tecnico' ? nextMuted : roomState.muted.tecnico,
    });
  };

  if (!token) {
    return (
      <LoginScreen
        onLogin={(tk, u) => {
          localStorage.setItem('sala_token', tk);
          localStorage.setItem('sala_user', u.name);
          setToken(tk);
          setUserName(u.name);
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Users size={18} color="#60a5fa" />
          <span>Sala de Reunião Dual Gemini</span>
          <select
            value={selectedProjectId}
            disabled={Boolean(meetingId)}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            title="Projeto em pauta"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.status === 'active' ? 'Ativo' : 'Proposta'})
              </option>
            ))}
          </select>
        </div>

        <div className="btn-row">
          <select
            value={voiceMode}
            disabled={Boolean(meetingId)}
            onChange={(e) => setVoiceMode(e.target.value as VoiceMode)}
            title="Modo de voz"
          >
            <option value="realtime" disabled={useChatGptArchitect}>Voz Nativa Fluida (Gemini 3.8 Live)</option>
            <option value="hybrid">Voz Híbrida Econômica</option>
            <option value="text">Apenas Texto</option>
          </select>
          {chatGptConnected && (
            <label title="Envia trechos da transcrição e da memória ao ChatGPT usando a cota do seu plano.">
              <input
                type="checkbox"
                checked={useChatGptArchitect}
                disabled={Boolean(meetingId)}
                onChange={(event) => {
                  setUseChatGptArchitect(event.target.checked);
                  if (event.target.checked && voiceMode === 'realtime') setVoiceMode('hybrid');
                }}
              /> GPT Arquiteto (plano ChatGPT)
            </label>
          )}
          {chatGptConnected && <a className="btn sm" href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">Uso do ChatGPT</a>}
          {!chatGptConnected && (
            <button className="btn sm" disabled={Boolean(meetingId)} data-oai-siwc-button onClick={async () => {
              try {
                const { url } = await apiFetch<{ url: string }>('/api/chatgpt/connect', { method: 'POST' }, token);
                window.location.assign(url);
              } catch (error) {
                setBanner(error instanceof Error ? error.message : 'Não foi possível conectar o ChatGPT.');
              }
            }}>Continuar com ChatGPT</button>
          )}

          {voiceMode === 'realtime' && (
            <>
              <select
                value={strategistVoice}
                disabled={Boolean(meetingId)}
                onChange={(e) => setStrategistVoice(e.target.value)}
                title="Voz do Gemini Estratégico"
              >
                <option value="Fenrir">Estratégico: Fenrir (Grave)</option>
                <option value="Charon">Estratégico: Charon (Calma)</option>
                <option value="Puck">Estratégico: Puck (Leve)</option>
                <option value="Kore">Estratégico: Kore (Firme)</option>
                <option value="Aoede">Estratégico: Aoede (Fluida)</option>
              </select>
              <select
                value={techVoice}
                disabled={Boolean(meetingId)}
                onChange={(e) => setTechVoice(e.target.value)}
                title="Voz do Gemini Técnico"
              >
                <option value="Aoede">Técnico: Aoede (Fluida)</option>
                <option value="Kore">Técnico: Kore (Firme)</option>
                <option value="Fenrir">Técnico: Fenrir (Grave)</option>
                <option value="Puck">Técnico: Puck (Leve)</option>
                <option value="Charon">Técnico: Charon (Calma)</option>
              </select>
            </>
          )}

          <span className={`pill ${health?.providers.geminiConfigured ? 'ok' : 'warn'}`}>
            Gemini 3.8 Live: {health?.providers.geminiConfigured ? '2 Consultores Ativos' : 'Sem chave'}
          </span>
          <span className="pill">
            Mês: US$ {(usage?.monthlySpentUsd ?? 0).toFixed(4)}
          </span>
          <button className="btn sm" onClick={() => setKeysModalOpen(true)} title="Atualizar chave Gemini">
            <KeyRound size={13} /> Chave API
          </button>
          <button
            className="btn sm"
            onClick={() => {
              stopMic();
              localStorage.removeItem('sala_token');
              setToken(null);
            }}
            title="Sair"
          >
            <LogOut size={13} />
          </button>
        </div>
      </header>

      <div className="main-grid">
        <main className="stage-col">
          {banner && (
            <div className="msg system" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>{banner}</span>
              <button className="btn sm" onClick={() => setBanner('')}>
                OK
              </button>
            </div>
          )}

          {/* 3 PARTICIPANTES */}
          <section className="participants-grid">
            <ParticipantCard
              role="user"
              name={userName}
              subtitle="Proprietário • Decisão Final"
              voiceLabel={micOn ? `Mic -> ${resolveMicTarget() === 'estrategista' ? 'Estratégico' : 'Técnico'}` : 'Microfone desligado'}
              isSpeaking={roomState.activeSpeaker === 'user' || Boolean(interimSpeech)}
              isListening={Boolean(meetingId) && roomState.activeSpeaker !== 'user'}
              isMuted={!micOn}
            />
            <ParticipantCard
              role="estrategista"
              name="Gemini Estratégico"
              subtitle="Negócios • Comercial • Riscos"
              voiceLabel={voiceMode === 'realtime' ? `Voz nativa: ${strategistVoice}` : voiceMode === 'hybrid' ? 'Voz do navegador' : ''}
              isSpeaking={roomState.activeSpeaker === 'estrategista'}
              isListening={Boolean(meetingId) && !roomState.muted.estrategista && roomState.mode !== 'solo_tecnico'}
              isMuted={roomState.muted.estrategista || roomState.mode === 'solo_tecnico'}
              volume={volumes.estrategista}
              apiConfigured={health?.providers.geminiConfigured}
              onToggleMute={() => handleMuteToggle('estrategista')}
              onVolumeChange={(v) => {
                setVolumes((p) => ({ ...p, estrategista: v }));
                voiceRef.current?.setVolume('estrategista', v);
              }}
              onInterrupt={handleInterrupt}
              onFocusSolo={() => handleModeToggle('estrategista')}
              isSoloActive={roomState.mode === 'solo_estrategista'}
            />
            <ParticipantCard
              role="tecnico"
              name={techLabel}
              subtitle="Arquitetura • Código • Contrapontos"
              voiceLabel={voiceMode === 'realtime' ? `Voz nativa: ${techVoice}` : voiceMode === 'hybrid' ? 'Voz do navegador' : ''}
              isSpeaking={roomState.activeSpeaker === 'tecnico'}
              isListening={Boolean(meetingId) && !roomState.muted.tecnico && roomState.mode !== 'solo_estrategista'}
              isMuted={roomState.muted.tecnico || roomState.mode === 'solo_estrategista'}
              volume={volumes.tecnico}
              apiConfigured={useChatGptArchitect ? chatGptConnected : health?.providers.geminiConfigured}
              onToggleMute={() => handleMuteToggle('tecnico')}
              onVolumeChange={(v) => {
                setVolumes((p) => ({ ...p, tecnico: v }));
                voiceRef.current?.setVolume('tecnico', v);
              }}
              onInterrupt={handleInterrupt}
              onFocusSolo={() => handleModeToggle('tecnico')}
              isSoloActive={roomState.mode === 'solo_tecnico'}
            />
          </section>

          {/* TRANSCRIÇÃO EM TEMPO REAL */}
          <section className="transcript-box">
            {transcript.length === 0 && (
              <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--muted)', maxWidth: 500, lineHeight: 1.6 }}>
                <p style={{ margin: 0, fontWeight: 600, color: 'var(--text)' }}>Gemini Estratégico e {techLabel}</p>
                <p style={{ fontSize: 12.5 }}>
                  {useChatGptArchitect ? 'O arquiteto usa a cota do plano ChatGPT e recebe trechos da transcrição e da memória.' : 'Os consultores compartilham a memória do projeto.'}
                  <br />
                  <em>"Estratégico, analise essa proposta"</em> • <em>"{useChatGptArchitect ? 'Arquiteto' : 'Técnico'}, critique essa ideia"</em> • <em>"Debatam essa questão"</em>
                </p>
              </div>
            )}
            {transcript.map((item) => (
              <div key={item.id} className={`msg ${item.speaker}`}>
                <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3, opacity: 0.85 }}>
                  {item.speaker === 'user'
                    ? userName
                    : item.speaker === 'estrategista'
                      ? `Gemini Estratégico (${strategistVoice})`
                      : item.speaker === 'tecnico'
                        ? techLabel
                        : 'Sistema'}
                  {item.turn_type === 'debate' ? ' • DEBATE' : ''}
                </div>
                {item.content}
              </div>
            ))}
            {liveCaption && (
              <div className={`msg ${liveCaption.speaker}`} style={{ opacity: 0.85 }}>
                <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3 }}>
                  {liveCaption.speaker === 'estrategista' ? 'Gemini Estratégico (falando ao vivo...)' : 'Gemini Técnico (falando ao vivo...)'}
                </div>
                {liveCaption.text}
              </div>
            )}
            {interimSpeech && (
              <div className="msg user" style={{ opacity: 0.7 }}>
                <div style={{ fontSize: 11, fontWeight: 700 }}>{userName} (ouvindo...)</div>
                {interimSpeech}
              </div>
            )}
            <div ref={transcriptEndRef} />
          </section>

          {/* CONTROLES DA REUNIÃO */}
          <section className="controls-bar">
            {!meetingId ? (
              <div className="btn-row" style={{ justifyContent: 'space-between' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--muted)' }}>
                  <input
                    type="checkbox"
                    checked={recordingConsent}
                    onChange={(e) => setRecordingConsent(e.target.checked)}
                  />
                  <ShieldCheck size={14} color="#34d399" />
                  Autorizo transcrição e registro da ata desta reunião (LGPD)
                </label>
                <button className="btn primary" onClick={startMeeting}>
                  <Play size={15} /> Iniciar Reunião
                </button>
              </div>
            ) : (
              <>
                <div className="btn-row">
                  <button className={`btn ${micOn ? 'active-mic' : 'primary'}`} onClick={toggleMic}>
                    {micOn ? <MicOff size={15} /> : <Mic size={15} />}
                    {micOn ? 'Desligar Mic' : 'Falar (Mic)'}
                  </button>
                  {voiceMode === 'realtime' && roomState.mode === 'three_way' && (
                    <select
                      value={micTarget}
                      disabled={micOn}
                      onChange={(e) => setMicTarget(e.target.value as AiRole)}
                      title="Qual consultor ouve primeiro o microfone ao vivo"
                    >
                      <option value="estrategista">Mic para: Estratégico ({strategistVoice})</option>
                      <option value="tecnico">Mic para: Técnico ({techVoice})</option>
                    </select>
                  )}
                  <button className="btn" onClick={handleRequestFloor}>
                    <Hand size={15} /> Solicitar Palavra
                  </button>
                  <button
                    className="btn danger"
                    onClick={handleInterrupt}
                    disabled={roomState.activeSpeaker !== 'estrategista' && roomState.activeSpeaker !== 'tecnico'}
                  >
                    Interromper IA
                  </button>
                  <button className="btn" onClick={handleStartDebate} disabled={roomState.isDebating}>
                    <Swords size={15} />
                    {roomState.isDebating
                      ? `Debate (${roomState.debateRound}/${roomState.debateMaxRounds})`
                      : 'Iniciar Debate (2 rodadas)'}
                  </button>
                  <button
                    className="btn"
                    onClick={() => sendUtterance('Salvem essa informação na memória.')}
                    title="Salvar último ponto na memória pendente"
                  >
                    <BookmarkPlus size={15} /> Salvar na Memória
                  </button>
                  <button className="btn danger" style={{ marginLeft: 'auto' }} onClick={() => endMeetingAndGenerateMinutes()}>
                    <PhoneOff size={15} /> Encerrar e Gerar Ata
                  </button>
                </div>

                <form
                  className="btn-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendUtterance(textInput);
                  }}
                >
                  <input
                    className="input-field"
                    style={{ flex: 1 }}
                    placeholder='Fale no microfone ou digite: "Estratégico, analise...", "Técnico, critique...", "Vocês dois..."'
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                  />
                  <button className="btn sm" type="button" onClick={() => sendUtterance(textInput, 'estrategista')} disabled={!textInput.trim()}>
                    Só Estratégico
                  </button>
                  <button className="btn sm" type="button" onClick={() => sendUtterance(textInput, 'tecnico')} disabled={!textInput.trim()}>
                    Só Técnico
                  </button>
                  <button className="btn sm" type="button" onClick={() => sendUtterance(textInput, 'both')} disabled={!textInput.trim()}>
                    Ambos
                  </button>
                  <button className="btn primary" type="submit" disabled={!textInput.trim()}>
                    <Send size={14} /> Enviar
                  </button>
                </form>
              </>
            )}
          </section>
        </main>

        <SidePanels
          memories={memories}
          decisions={decisions}
          tasks={tasks}
          documents={documents}
          meetings={meetings}
          usage={usage}
          onApproveMemory={async (id, approvalStatus) => {
            await apiFetch(`/api/memory/${id}/status`, { method: 'PATCH', body: JSON.stringify({ approvalStatus }) }, token);
            await loadWorkspaceData(selectedProjectId);
          }}
          onAddMemory={async (title, content, category, factType) => {
            await apiFetch(
              '/api/memory',
              { method: 'POST', body: JSON.stringify({ projectId: selectedProjectId || null, title, content, category, factType }) },
              token
            );
            await loadWorkspaceData(selectedProjectId);
          }}
          onAddDecision={async (title, description) => {
            await apiFetch(
              '/api/decisions',
              { method: 'POST', body: JSON.stringify({ projectId: selectedProjectId || null, meetingId, title, description }) },
              token
            );
            await loadWorkspaceData(selectedProjectId);
          }}
          onUpdateDecision={async (id, status) => {
            await apiFetch(`/api/decisions/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }, token);
            await loadWorkspaceData(selectedProjectId);
          }}
          onAddTask={async (title, owner, priority) => {
            await apiFetch(
              '/api/tasks',
              { method: 'POST', body: JSON.stringify({ projectId: selectedProjectId || null, meetingId, title, owner, priority }) },
              token
            );
            await loadWorkspaceData(selectedProjectId);
          }}
          onUpdateTask={async (id, status) => {
            await apiFetch(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }, token);
            await loadWorkspaceData(selectedProjectId);
          }}
          onUploadDocument={async (title, contentText) => {
            await apiFetch(
              '/api/documents',
              { method: 'POST', body: JSON.stringify({ projectId: selectedProjectId || null, meetingId, title, contentText }) },
              token
            );
            await loadWorkspaceData(selectedProjectId);
            setBanner(`Documento "${title}" compartilhado com os dois consultores Gemini.`);
          }}
          onOpenMeetingMinutes={(m) => {
            setReviewMinutes({
              meetingId: m.id,
              markdown: m.minutes_markdown || '',
              minutesJson: {},
            });
          }}
        />
      </div>

      {reviewMinutes && (
        <MinutesReviewModal
          meetingId={reviewMinutes.meetingId}
          initialMarkdown={reviewMinutes.markdown}
          minutesJson={reviewMinutes.minutesJson}
          onConsolidate={async (markdown, minutesJson) => {
            await apiFetch(
              `/api/meetings/${reviewMinutes.meetingId}/consolidate`,
              { method: 'POST', body: JSON.stringify({ markdown, minutes: minutesJson }) },
              token
            );
            setBanner('Ata aprovada e consolidada na Memória Permanente + espelho local do Google Drive!');
            await loadWorkspaceData(selectedProjectId);
          }}
          onClose={() => setReviewMinutes(null)}
        />
      )}

      {keysModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ width: 'min(460px, 100%)' }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Configurar Chave Gemini API (somente no backend)</h3>
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
              A chave fica armazenada apenas no backend local autenticado e nunca é exposta no navegador.
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              Gemini API Key (status atual: {health?.providers.geminiConfigured ? 'conectada' : 'não configurada'})
              <input
                className="input-field"
                type="password"
                placeholder="AIza... ou AQ...."
                value={geminiKeyInput}
                onChange={(e) => setGeminiKeyInput(e.target.value)}
              />
            </label>
            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setKeysModalOpen(false)}>
                Cancelar
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  await apiFetch(
                    '/api/settings/keys',
                    { method: 'POST', body: JSON.stringify({ geminiApiKey: geminiKeyInput || undefined }) },
                    token
                  );
                  setGeminiKeyInput('');
                  setKeysModalOpen(false);
                  setBanner('Chave Gemini atualizada no backend com sucesso!');
                  await loadWorkspaceData(selectedProjectId);
                }}
              >
                Salvar no Backend
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default App;
