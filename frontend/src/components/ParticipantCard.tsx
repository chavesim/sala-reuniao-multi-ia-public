import React from 'react';
import { Hand, Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import type { AiRole } from '../types';

interface Props {
  role: 'user' | AiRole;
  name: string;
  subtitle: string;
  voiceLabel: string;
  isSpeaking: boolean;
  isListening: boolean;
  isMuted: boolean;
  volume?: number;
  apiConfigured?: boolean;
  onToggleMute?: () => void;
  onVolumeChange?: (v: number) => void;
  onInterrupt?: () => void;
  onFocusSolo?: () => void;
  isSoloActive?: boolean;
}

export const ParticipantCard: React.FC<Props> = ({
  role,
  name,
  subtitle,
  voiceLabel,
  isSpeaking,
  isListening,
  isMuted,
  volume,
  apiConfigured,
  onToggleMute,
  onVolumeChange,
  onInterrupt,
  onFocusSolo,
  isSoloActive,
}) => {
  const speakingClass = isSpeaking ? `speaking-${role}` : '';
  const colorVar = role === 'user' ? 'var(--user)' : role === 'estrategista' ? 'var(--chatgpt)' : 'var(--gemini)';

  return (
    <div className={`p-card ${speakingClass} ${isMuted ? 'muted' : ''}`}>
      <div className="p-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className={`avatar ${role}`}>
            {role === 'user' ? 'EU' : role === 'estrategista' ? 'EST' : 'TEC'}
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{name}</div>
            <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{subtitle}</div>
          </div>
        </div>
        <div className={`wave ${isSpeaking ? 'active' : ''}`} style={{ color: colorVar }}>
          <span />
          <span />
          <span />
          <span />
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }}>
        <span style={{ color: isSpeaking ? colorVar : 'var(--muted)', fontWeight: isSpeaking ? 600 : 400 }}>
          {isMuted
            ? '🔇 Silenciado'
            : isSpeaking
              ? '🗣️ Falando agora'
              : isListening
                ? '👂 Ouvindo'
                : '⏸️ Em espera'}
        </span>
        <span style={{ color: 'var(--muted)' }}>{voiceLabel}</span>
      </div>

      {role !== 'user' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Volume2 size={14} color="var(--muted)" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume ?? 0.9}
              onChange={(e) => onVolumeChange?.(Number(e.target.value))}
              style={{ flex: 1 }}
              title="Volume individual"
            />
            <span style={{ fontSize: 11, color: 'var(--muted)', width: 32 }}>
              {Math.round((volume ?? 0.9) * 100)}%
            </span>
          </div>

          <div className="btn-row">
            <button className="btn sm" onClick={onToggleMute} title="Silenciar participante">
              {isMuted ? <VolumeX size={13} /> : <Mic size={13} />}
              {isMuted ? 'Ativar' : 'Silenciar'}
            </button>
            {isSpeaking && (
              <button className="btn sm danger" onClick={onInterrupt}>
                <Hand size={13} /> Interromper
              </button>
            )}
            <button
              className={`btn sm ${isSoloActive ? 'primary' : ''}`}
              onClick={onFocusSolo}
              title="Alternar reunião individual 1:1"
            >
              {isSoloActive ? 'Sair 1:1' : 'Só 1:1'}
            </button>
          </div>

          <div style={{ fontSize: 11, color: apiConfigured ? '#34d399' : '#fbbf24' }}>
            {apiConfigured ? '● API conectada' : '○ Sem API key no .env (modo demo)'}
          </div>
        </>
      )}

      {role === 'user' && (
        <div style={{ fontSize: 11.5, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
          {isMuted ? <MicOff size={13} /> : <Mic size={13} color="#34d399" />}
          Prioridade máxima de fala e decisão final
        </div>
      )}
    </div>
  );
};
