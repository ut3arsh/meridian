import React from 'react';
import { MeridianMark } from './MeridianMark.js';

export interface MeridianWordmarkProps {
  size?: 'sm' | 'md' | 'lg';
  showSubtitle?: boolean;
  showIcon?: boolean;
}

export const MeridianWordmark: React.FC<MeridianWordmarkProps> = ({
  size = 'md',
  showSubtitle = true,
  showIcon = true,
}) => {
  const isSm = size === 'sm';
  const isLg = size === 'lg';

  const iconSize = isSm ? 20 : isLg ? 30 : 26;
  const titleSize = isSm ? '0.95rem' : isLg ? '1.35rem' : '1.1rem';
  const subtitleSize = isSm ? '0.62rem' : isLg ? '0.74rem' : '0.68rem';

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: isSm ? 8 : 10 }}>
      {showIcon && <MeridianMark size={iconSize} />}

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
