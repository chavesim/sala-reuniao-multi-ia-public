import React, { useState } from 'react';
import { Check, DollarSign, FileUp, Plus, X } from 'lucide-react';
import type { Decision, DocumentItem, MeetingRecord, MemoryItem, TaskItem } from '../types';

interface UsageSummary {
  monthlySpentUsd: number;
  monthlyLimitUsd: number;
  breakdown: Array<{
    provider: string;
    model: string;
    modality: string;
    input_tokens: number;
    output_tokens: number;
    cost_usd: number;
    calls: number;
  }>;
}

interface Props {
  memories: MemoryItem[];
  decisions: Decision[];
  tasks: TaskItem[];
  documents: DocumentItem[];
  meetings: MeetingRecord[];
  usage: UsageSummary | null;
  onApproveMemory: (id: string, status: 'approved' | 'rejected') => Promise<void>;
  onAddMemory: (title: string, content: string, category: string, factType: 'fact' | 'suggestion' | 'approved_decision') => Promise<void>;
  onAddDecision: (title: string, description: string) => Promise<void>;
  onUpdateDecision: (id: string, status: 'approved' | 'rejected') => Promise<void>;
  onAddTask: (title: string, owner: string, priority: 'low' | 'medium' | 'high') => Promise<void>;
  onUpdateTask: (id: string, status: 'done' | 'pending') => Promise<void>;
  onUploadDocument: (title: string, contentText: string) => Promise<void>;
  onOpenMeetingMinutes: (m: MeetingRecord) => void;
}

export const SidePanels: React.FC<Props> = ({
  memories,
  decisions,
  tasks,
  documents,
  meetings,
  usage,
  onApproveMemory,
  onAddMemory,
  onAddDecision,
  onUpdateDecision,
  onAddTask,
  onUpdateTask,
  onUploadDocument,
  onOpenMeetingMinutes,
}) => {
  const [tab, setTab] = useState<'memory' | 'decisions' | 'tasks' | 'docs' | 'history' | 'costs'>('memory');

  // Quick form states
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memCat, setMemCat] = useState('contexto_geral');
  const [decTitle, setDecTitle] = useState('');
  const [decDesc, setDecDesc] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskOwner, setTaskOwner] = useState('Usuário');
  const [docTitle, setDocTitle] = useState('');
  const [docContent, setDocContent] = useState('');

  const pendingMemCount = memories.filter((m) => m.approval_status === 'pending_approval').length;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDocTitle(file.name);
    const reader = new FileReader();
    reader.onload = () => setDocContent(String(reader.result || ''));
    reader.readAsText(file);
  };

  return (
    <aside className="side-col">
      <div className="tabs">
        <button className={`tab ${tab === 'memory' ? 'active' : ''}`} onClick={() => setTab('memory')}>
          Memória {pendingMemCount > 0 ? `(${pendingMemCount})` : ''}
        </button>
        <button className={`tab ${tab === 'decisions' ? 'active' : ''}`} onClick={() => setTab('decisions')}>
          Decisões
        </button>
        <button className={`tab ${tab === 'tasks' ? 'active' : ''}`} onClick={() => setTab('tasks')}>
          Tarefas
        </button>
        <button className={`tab ${tab === 'docs' ? 'active' : ''}`} onClick={() => setTab('docs')}>
          Docs
        </button>
        <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>
          Atas
        </button>
        <button className={`tab ${tab === 'costs' ? 'active' : ''}`} onClick={() => setTab('costs')}>
          Custos
        </button>
      </div>

      <div className="side-body">
        {tab === 'memory' && (
          <>
            <div className="card-item">
              <strong style={{ fontSize: 12 }}>Novo Registro na Memória</strong>
              <input
                className="input-field"
                placeholder="Título do registro"
                value={memTitle}
                onChange={(e) => setMemTitle(e.target.value)}
              />
              <select value={memCat} onChange={(e) => setMemCat(e.target.value)}>
                <option value="contexto_geral">Contexto Geral</option>
                <option value="regras_comerciais">Regras Comerciais</option>
                <option value="arquitetura">Arquitetura Técnica</option>
                <option value="decisoes">Decisões Aprovadas</option>
                <option value="preferencias_regras">Preferências e Regras</option>
                <option value="custos">Custos e Investimentos</option>
              </select>
              <textarea
                rows={2}
                placeholder="Conteúdo (nunca salve senhas ou chaves de API)"
                value={memContent}
                onChange={(e) => setMemContent(e.target.value)}
              />
              <button
                className="btn sm primary"
                onClick={async () => {
                  if (!memTitle.trim() || !memContent.trim()) return;
                  await onAddMemory(memTitle.trim(), memContent.trim(), memCat, 'fact');
                  setMemTitle('');
                  setMemContent('');
                }}
              >
                <Plus size={13} /> Salvar na Memória
              </button>
            </div>

            {memories.map((m) => (
              <div key={m.id} className="card-item">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                  <strong>{m.title}</strong>
                  <span style={{ fontSize: 10.5, color: m.approval_status === 'pending_approval' ? '#fbbf24' : '#34d399' }}>
                    {m.approval_status} • v{m.version}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                  {m.category} • {m.fact_type} • autor: {m.author}
                </div>
                <div style={{ lineHeight: 1.4 }}>{m.content}</div>
                {m.approval_status === 'pending_approval' && (
                  <div className="btn-row">
                    <button className="btn sm success" onClick={() => onApproveMemory(m.id, 'approved')}>
                      <Check size={12} /> Aprovar
                    </button>
                    <button className="btn sm danger" onClick={() => onApproveMemory(m.id, 'rejected')}>
                      <X size={12} /> Rejeitar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {tab === 'decisions' && (
          <>
            <div className="card-item">
              <strong style={{ fontSize: 12 }}>Registrar Decisão</strong>
              <input className="input-field" placeholder="Título" value={decTitle} onChange={(e) => setDecTitle(e.target.value)} />
              <textarea rows={2} placeholder="Descrição" value={decDesc} onChange={(e) => setDecDesc(e.target.value)} />
              <button
                className="btn sm primary"
                onClick={async () => {
                  if (!decTitle.trim() || !decDesc.trim()) return;
                  await onAddDecision(decTitle.trim(), decDesc.trim());
                  setDecTitle('');
                  setDecDesc('');
                }}
              >
                <Plus size={13} /> Aprovar Decisão
              </button>
            </div>
            {decisions.map((d) => (
              <div key={d.id} className="card-item">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <strong>{d.title}</strong>
                  <span style={{ fontSize: 11, color: d.status === 'approved' ? '#34d399' : '#fbbf24' }}>{d.status}</span>
                </div>
                <div>{d.description}</div>
                {d.status === 'pending' && (
                  <div className="btn-row">
                    <button className="btn sm success" onClick={() => onUpdateDecision(d.id, 'approved')}>
                      Aprovar
                    </button>
                    <button className="btn sm danger" onClick={() => onUpdateDecision(d.id, 'rejected')}>
                      Rejeitar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </>
        )}

        {tab === 'tasks' && (
          <>
            <div className="card-item">
              <strong style={{ fontSize: 12 }}>Nova Tarefa</strong>
              <input className="input-field" placeholder="Descrição da tarefa" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
              <input className="input-field" placeholder="Responsável" value={taskOwner} onChange={(e) => setTaskOwner(e.target.value)} />
              <button
                className="btn sm primary"
                onClick={async () => {
                  if (!taskTitle.trim()) return;
                  await onAddTask(taskTitle.trim(), taskOwner.trim() || 'Usuário', 'medium');
                  setTaskTitle('');
                }}
              >
                <Plus size={13} /> Criar Tarefa
              </button>
            </div>
            {tasks.map((t) => (
              <div key={t.id} className="card-item">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                  <strong style={{ textDecoration: t.status === 'done' ? 'line-through' : 'none' }}>{t.title}</strong>
                  <button
                    className={`btn sm ${t.status === 'done' ? 'success' : ''}`}
                    onClick={() => onUpdateTask(t.id, t.status === 'done' ? 'pending' : 'done')}
                  >
                    <Check size={12} />
                  </button>
                </div>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                  Responsável: {t.owner} • Prioridade: {t.priority}
                </div>
              </div>
            ))}
          </>
        )}

        {tab === 'docs' && (
          <>
            <div className="card-item">
              <strong style={{ fontSize: 12 }}>Compartilhar Documento na Sala</strong>
              <label className="btn sm" style={{ justifyContent: 'center' }}>
                <FileUp size={13} /> Carregar .txt / .md / .json
                <input type="file" accept=".txt,.md,.json,.csv" hidden onChange={handleFileChange} />
              </label>
              <input className="input-field" placeholder="Título do documento" value={docTitle} onChange={(e) => setDocTitle(e.target.value)} />
              <textarea rows={3} placeholder="Cole o texto do documento para as 2 IAs analisarem..." value={docContent} onChange={(e) => setDocContent(e.target.value)} />
              <button
                className="btn sm primary"
                onClick={async () => {
                  if (!docTitle.trim() || !docContent.trim()) return;
                  await onUploadDocument(docTitle.trim(), docContent.trim());
                  setDocTitle('');
                  setDocContent('');
                }}
              >
                Compartilhar com as IAs
              </button>
            </div>
            {documents.map((d) => (
              <div key={d.id} className="card-item">
                <strong>{d.title}</strong>
                <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{d.preview}</div>
              </div>
            ))}
          </>
        )}

        {tab === 'history' && (
          <>
            {meetings.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Nenhuma reunião anterior registrada.</div>}
            {meetings.map((m) => (
              <div key={m.id} className="card-item">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <strong>{m.title}</strong>
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>{m.status}</span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                  {new Date(m.started_at).toLocaleString('pt-BR')} • {m.project_name || 'Geral'} • US$ {Number(m.total_estimated_cost_usd || 0).toFixed(4)}
                </div>
                {m.minutes_markdown && (
                  <button className="btn sm" onClick={() => onOpenMeetingMinutes(m)}>
                    Ver Ata
                  </button>
                )}
              </div>
            ))}
          </>
        )}

        {tab === 'costs' && (
          <>
            <div className="card-item">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <DollarSign size={15} color="#34d399" />
                <strong>Consumo Estimado no Mês</strong>
              </div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>
                US$ {(usage?.monthlySpentUsd ?? 0).toFixed(4)}
                <span style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 400 }}>
                  {' '}/ US$ {(usage?.monthlyLimitUsd ?? 20).toFixed(2)} limite
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                Assinaturas ChatGPT Plus e Google AI Pro não incluem créditos das APIs. O limite mensal trava chamadas automaticamente para evitar surpresas.
              </div>
            </div>
            {(usage?.breakdown || []).map((b, i) => (
              <div key={i} className="card-item">
                <strong>
                  {b.provider.toUpperCase()} — {b.model}
                </strong>
                <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                  {b.modality} • {b.calls} chamadas • in {b.input_tokens} / out {b.output_tokens} tokens
                </div>
                <div style={{ fontWeight: 600, color: '#34d399' }}>US$ {Number(b.cost_usd || 0).toFixed(5)}</div>
              </div>
            ))}
          </>
        )}
      </div>
    </aside>
  );
};
