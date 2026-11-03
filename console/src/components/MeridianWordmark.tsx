import React from 'react';

export interface MeridianWordmarkProps {
  size?: 'sm' | 'md' | 'lg';
  showSubtitle?: boolean;
}

export const MeridianWordmark: React.FC<MeridianWordmarkProps> = ({
  size = 'md',
  showSubtitle = true,
}) => {
  const isSm = size === 'sm';
  const isLg = size === 'lg';

  const iconSize = isSm ? 18 : isLg ? 28 : 22;
  const titleSize = isSm ? '0.95rem' : isLg ? '1.35rem' : '1.1rem';
  const subtitleSize = isSm ? '0.62rem' : isLg ? '0.74rem' : '0.68rem';

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: isSm ? 8 : 10 }}>
      {/* Self-contained Geometric Meridian Compass Mark */}
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        style={{ flexShrink: 0 }}
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.8" opacity="0.8" />
        <ellipse cx="12" cy="12" rx="4.8" ry="10" stroke="var(--color-accent)" strokeWidth="1.8" />
        <line x1="12" y1="2" x2="12" y2="22" stroke="var(--color-accent)" strokeWidth="1.8" />
        <circle cx="12" cy="12" r="2.2" fill="var(--color-accent)" />
      </svg>

      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <span
          style={{
            fontSize: titleSize,
            fontWeight: 800,
            letterSpacing: '0.08em',
            lineHeight: 1.15,
            color: 'var(--color-text-main)',
            textTransform: 'uppercase',
          }}
        >
          Meridian
        </span>
        {showSubtitle && (
          <span
            style={{
              fontSize: subtitleSize,
              fontWeight: 600,
              letterSpacing: '0.12em',
              lineHeight: 1.2,
              color: 'var(--color-accent)',
              textTransform: 'uppercase',
              marginTop: 1,
            }}
          >
            Trust Clearinghouse
          </span>
        )}
      </div>
    </div>
  );
};
