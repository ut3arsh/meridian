import React, { useState } from 'react';
import { api, setStoredApiKey } from '../lib/api-client.js';

export interface LoginScreenProps {
  onLoginSuccess: (role: 'admin' | 'viewer') => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onLoginSuccess }) => {
  const [apiKey, setApiKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        <div style={{ marginBottom: 24, textAlign: 'center' }}>
          <h1
            style={{
              fontSize: '1.4rem',
              fontWeight: 700,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
            }}
          >
            Meridian Trust Console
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
              autoFocus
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
