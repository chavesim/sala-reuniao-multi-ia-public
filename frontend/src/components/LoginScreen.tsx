import React, { useState } from 'react';
import { Lock, Users } from 'lucide-react';
import { apiFetch } from '../api';

interface Props {
  onLogin: (token: string, user: { id: string; email: string; name: string }) => void;
}

export const LoginScreen: React.FC<Props> = ({ onLogin }) => {
  const [email, setEmail] = useState('admin@local.dev');
  const [password, setPassword] = useState('reuniao2026');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: { id: string; email: string; name: string } }>(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ email, password }) }
      );
      onLogin(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao entrar');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 20 }}>
      <form onSubmit={handleSubmit} className="modal-card" style={{ width: 'min(420px, 100%)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="avatar user">
            <Users size={20} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>Sala de Reunião Multi-IA</h2>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              Você • Gemini Estratégico • Gemini Técnico — Memória Compartilhada
            </div>
          </div>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
          E-mail
          <input className="input-field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
          Senha
          <input className="input-field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>

        {error && <div style={{ color: '#fca5a5', fontSize: 12.5 }}>{error}</div>}

        <button className="btn primary" type="submit" disabled={loading} style={{ justifyContent: 'center' }}>
          <Lock size={15} /> {loading ? 'Autenticando...' : 'Entrar na Sala'}
        </button>

        <div style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.4 }}>
          Ambiente local autenticado (JWT). Credenciais padrão de desenvolvimento configuradas em <code>.env</code>.
        </div>
      </form>
    </div>
  );
};
