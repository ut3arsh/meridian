import React from 'react';

export interface MeridianMarkProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

/** Prime Meridian + security crest emblem (32x32 grid). */
export const MeridianMark: React.FC<MeridianMarkProps> = ({
  size = 24,
  className,
  style,
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    className={className}
    style={{ flexShrink: 0, display: 'block', ...style }}
    aria-hidden="true"
    data-testid="meridian-mark"
  >
    <path
      d="M16 2.5C23.6 2.5 28.5 4.3 28.5 11.4V17.4C28.5 23.9 22.8 27.9 16 29.5C9.2 27.9 3.5 23.9 3.5 17.4V11.4C3.5 4.3 8.4 2.5 16 2.5Z"
      fill="#0B111E"
      stroke="#334155"
      strokeWidth="1.5"
    />
    <path
      d="M16 6.8C10.8 9.8 10.8 22.2 16 25.2C21.2 22.2 21.2 9.8 16 6.8Z"
      stroke="#94A3B8"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <line
      x1="16"
      y1="6.2"
      x2="16"
      y2="25.8"
      stroke="#F8FAFC"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <circle cx="16" cy="16" r="3.5" fill="#0B111E" />
    <circle cx="16" cy="16" r="2.2" fill="#10B981" />
  </svg>
);
