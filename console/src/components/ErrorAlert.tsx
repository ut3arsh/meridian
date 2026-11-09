import React from 'react';

export interface ErrorAlertProps {
  title?: string;
  message?: string;
  error?: unknown;
  onRetry?: () => void;
  style?: React.CSSProperties;
}

/**
 * Strips internal file paths, stack traces, and database connection strings from client-displayed error details.
 */
export function sanitizeTechnicalDetail(err: unknown): string {
  if (!err) return '';
  const raw = err instanceof Error ? err.stack || err.message : String(err);
  return raw
    // Strip Windows file paths like C:\Users\... or C:/Users/...
    .replace(/[a-zA-Z]:[\\/][^:\r\n\s"']+/g, '[REDACTED_PATH]')
    // Strip unix absolute file paths
    .replace(/(?:^|[\s"'])(\/(?:[a-zA-Z0-9_.-]+\/)+[a-zA-Z0-9_.-]+)/g, ' [REDACTED_PATH]')
    // Strip stack trace frames
    .replace(/^\s*at\s+.*$/gm, '')
    // Strip database credentials
    .replace(/postgresql:\/\/[^@]+@/gi, 'postgresql://[REDACTED_USER]:[REDACTED_PASSWORD]@')
    .replace(/(?:gsk_|AIza|sk-|mka_)[a-zA-Z0-9_\-]+/g, '[REDACTED_KEY]')
    .replace(/\n\s*\n/g, '\n')
    .trim();
}

export const ErrorAlert: React.FC<ErrorAlertProps> = ({
  title = 'Service Temporarily Unavailable',
  message = 'Unable to reach the clearinghouse service or database. Please verify service health and retry.',
  error,
  onRetry,
  style,
}) => {
  const sanitized = error ? sanitizeTechnicalDetail(error) : '';

  return (
    <div
      role="alert"
      className="meridian-error-alert card"
      style={{
        border: '1px solid rgba(239, 68, 68, 0.4)',
        backgroundColor: 'var(--color-danger-bg, rgba(239, 68, 68, 0.08))',
        borderRadius: 8,
        padding: '16px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        ...style,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          {/* Warning Icon (SVG, no emoji) */}
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              backgroundColor: 'rgba(239, 68, 68, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              color: '#ef4444',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </div>

          <div>
            <h3 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 4px 0', color: 'var(--color-text, #f8fafc)' }}>
              {title}
            </h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--color-text-muted, #94a3b8)', margin: 0, lineHeight: 1.45 }}>
              {message}
            </p>
          </div>
        </div>

        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="btn btn-primary"
            style={{
              padding: '6px 14px',
              fontSize: '0.8rem',
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            Retry
          </button>
        )}
      </div>

      {sanitized && (
        <details
          style={{
            marginTop: 4,
            padding: '6px 10px',
            backgroundColor: 'rgba(0, 0, 0, 0.15)',
            borderRadius: 6,
            border: '1px solid rgba(239, 68, 68, 0.15)',
          }}
        >
          <summary
            style={{
              fontSize: '0.76rem',
              fontWeight: 600,
              color: 'var(--color-text-muted, #94a3b8)',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            Technical Details (safe redacted)
          </summary>
          <pre
            style={{
              margin: '8px 0 0 0',
              padding: '8px 10px',
              backgroundColor: 'rgba(0, 0, 0, 0.3)',
              borderRadius: 4,
              fontSize: '0.72rem',
              color: '#fca5a5',
              overflowX: 'auto',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontFamily: 'monospace',
            }}
          >
            {sanitized}
          </pre>
        </details>
      )}
    </div>
  );
};
