import React, { useState, useEffect } from 'react';
import { api, setStoredApiKey } from '../lib/api-client.js';
import { MeridianMark } from './MeridianMark.js';
import { MeridianWordmark } from './MeridianWordmark.js';

export interface LoginScreenProps {
  onLoginSuccess: (role: 'admin' | 'viewer') => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onLoginSuccess }) => {
  const [apiKey, setApiKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [judgeLogin, setJudgeLogin] = useState<{ enabled: boolean; key?: string } | null>(null);

  useEffect(() => {
    let mounted = true;
    api
      .getPublicConfig()
      .then((cfg) => {
        if (mounted && cfg.judgeLogin) {
          setJudgeLogin(cfg.judgeLogin);
        }
      })
      .catch(() => {
        // Public config optional; fails gracefully if backend is unreachable
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleJudgeLogin = async () => {
    if (!judgeLogin?.key) return;
    setLoading(true);
    setError(null);
    try {
      setStoredApiKey(judgeLogin.key);
      const res = await api.getMe();
      onLoginSuccess(res.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Judge login failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKey.trim();
    if (!trimmed) {
      setError('Please provide an API key.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      setStoredApiKey(trimmed);
      const res = await api.getMe();
      onLoginSuccess(res.role);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Authentication failed. Please verify your API key.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        backgroundColor: 'var(--color-bg)',
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: 420,
          padding: 32,
        }}
      >
        <div style={{ marginBottom: 24, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <MeridianMark size={30} />
            <MeridianWordmark size="lg" showSubtitle={false} showIcon={false} />
          </div>
          <h1
            style={{
              fontSize: '1.2rem',
              fontWeight: 700,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              marginTop: 10,
            }}
          >
            Trust Console
          </h1>
          <p
            style={{
              fontSize: '0.82rem',
              color: 'var(--color-text-muted)',
              marginTop: 4,
            }}
          >
            Autonomous Invoicing & AR Clearinghouse
          </p>
        </div>

        {error && (
          <div
            style={{
              padding: '10px 14px',
              backgroundColor: 'var(--color-danger-bg)',
              color: 'var(--color-danger)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              borderRadius: 6,
              fontSize: '0.82rem',
              marginBottom: 16,
            }}
          >
            {error}
          </div>
        )}

        {judgeLogin?.enabled && judgeLogin?.key && (
          <div style={{ marginBottom: 20 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleJudgeLogin}
              disabled={loading}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                padding: '10px 14px',
                fontWeight: 600,
                backgroundColor: 'rgba(59, 130, 246, 0.08)',
                border: '1px solid rgba(59, 130, 246, 0.3)',
                color: 'var(--color-text)',
                cursor: 'pointer',
                borderRadius: 6,
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: '#60a5fa' }}>
                <path d="M16 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1z" />
                <path d="M2 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1z" />
                <path d="M7 21h10" />
                <path d="M12 3v18" />
                <path d="M3 7h18" />
              </svg>
              <span>Enter as read-only judge</span>
              <span
                style={{
                  fontSize: '0.68rem',
                  padding: '2px 6px',
                  borderRadius: 4,
                  backgroundColor: 'rgba(59, 130, 246, 0.2)',
                  color: '#60a5fa',
                  marginLeft: 'auto',
                  fontWeight: 600,
                }}
              >
                READ-ONLY
              </span>
            </button>
            <p
              style={{
                fontSize: '0.72rem',
                color: 'var(--color-text-dim)',
                marginTop: 6,
                textAlign: 'center',
                lineHeight: 1.4,
              }}
            >
              Public evaluation key. Inspect cases, ledger, and telemetry with zero mutation access.
            </p>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                margin: '18px 0 14px 0',
                color: 'var(--color-text-dim)',
                fontSize: '0.72rem',
              }}
            >
              <div style={{ flex: 1, height: 1, backgroundColor: 'var(--color-border)' }} />
              <span style={{ padding: '0 8px' }}>or manual key</span>
              <div style={{ flex: 1, height: 1, backgroundColor: 'var(--color-border)' }} />
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group" style={{ marginBottom: 20 }}>
            <label className="form-label" htmlFor="api-key-input">
              Console API Key
            </label>
            <input
              id="api-key-input"
              type="password"
              className="form-input"
              placeholder="Enter ADMIN_API_KEY or VIEWER_API_KEY"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              disabled={loading}
              autoFocus={!judgeLogin?.enabled}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={loading}
          >
            {loading ? 'Authenticating...' : 'Sign In'}
          </button>
        </form>

        <div
          style={{
            marginTop: 20,
            fontSize: '0.75rem',
            color: 'var(--color-text-dim)',
            textAlign: 'center',
          }}
        >
          Session key is held in memory and sessionStorage only.
        </div>
      </div>
    </div>
  );
};
