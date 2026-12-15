import React, { useState } from 'react';
import { CheckCircle2, FileText, X } from 'lucide-react';

interface Props {
  meetingId: string;
  initialMarkdown: string;
  minutesJson: Record<string, unknown>;
  onConsolidate: (markdown: string, minutesJson: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
}

export const MinutesReviewModal: React.FC<Props> = ({
  initialMarkdown,
  minutesJson,
  onConsolidate,
  onClose,
}) => {
  const [markdown, setMarkdown] = useState(initialMarkdown);
  const [saving, setSaving] = useState(false);

  const handleConfirm = async () => {
    setSaving(true);
    try {
      await onConsolidate(markdown, minutesJson);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileText size={18} color="#60a5fa" />
            <h3 style={{ margin: 0, fontSize: 16 }}>Revisão da Ata — Aprovar antes de salvar na Memória Permanente</h3>
          </div>
          <button className="btn sm" onClick={onClose}>
            <X size={14} /> Fechar
          </button>
        </div>

        <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>
          Revise ou edite a ata abaixo. Somente após clicar em <strong>Aprovar e Consolidar</strong> as decisões, tarefas e registros de memória serão gravados permanentemente no PostgreSQL e arquivados no espelho do Google Drive.
        </div>

        <textarea
          value={markdown}
          onChange={(e) => setMarkdown(e.target.value)}
          rows={20}
          style={{ width: '100%', fontFamily: 'monospace', fontSize: 12.5, lineHeight: 1.5 }}
        />

        <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onClose}>
            Revisar Depois
          </button>
          <button className="btn success" onClick={handleConfirm} disabled={saving}>
            <CheckCircle2 size={15} /> {saving ? 'Consolidando...' : 'Aprovar e Consolidar na Memória'}
          </button>
        </div>
      </div>
    </div>
  );
};
