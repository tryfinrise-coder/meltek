import { useId } from 'react';

/** A friendly drawn character for the account button. Original artwork, soft-shaded to read as 3D at small sizes. */
export function Avatar({ size = 30 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  const g = (name: string) => `${name}-${id}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="avatar-art">
      <defs>
        <radialGradient id={g('bg')} cx="50%" cy="35%" r="70%"><stop offset="0" stopColor="#f6f7f9" /><stop offset="1" stopColor="#d9dde3" /></radialGradient>
        <radialGradient id={g('skin')} cx="42%" cy="38%" r="65%"><stop offset="0" stopColor="#ffe1c9" /><stop offset=".7" stopColor="#f5c3a0" /><stop offset="1" stopColor="#e3a983" /></radialGradient>
        <linearGradient id={g('hair')} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6b4a33" /><stop offset="1" stopColor="#3f2a1c" /></linearGradient>
        <linearGradient id={g('shirt')} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ef3340" /><stop offset="1" stopColor="#b8060f" /></linearGradient>
        <clipPath id={g('clip')}><circle cx="32" cy="32" r="32" /></clipPath>
      </defs>
      <g clipPath={`url(#${g('clip')})`}>
        <circle cx="32" cy="32" r="32" fill={`url(#${g('bg')})`} />
        {/* shoulders and neck */}
        <path d="M8 66c1-11 10-17 24-17s23 6 24 17z" fill={`url(#${g('shirt')})`} />
        <path d="M27 44h10v7c0 3-10 3-10 0z" fill="#e3a983" />
        {/* ears */}
        <ellipse cx="16.5" cy="32" rx="3.2" ry="4.2" fill="#eeb48f" />
        <ellipse cx="47.5" cy="32" rx="3.2" ry="4.2" fill="#eeb48f" />
        {/* face */}
        <ellipse cx="32" cy="31" rx="15.5" ry="17" fill={`url(#${g('skin')})`} />
        {/* hair */}
        <path d="M16 30c-1-12 6-19 16-19s17 6 16 19c-2-5-4-8-7-9-5 3-13 4-19 2-3 2-5 4-6 7z" fill={`url(#${g('hair')})`} />
        <path d="M23 15c6-3 15-3 20 2-6-1-12 0-17 3z" fill="#8a6447" opacity=".55" />
        {/* brows */}
        <path d="M22.5 25.5c2-1.6 4.6-1.8 6.6-.6" stroke="#4a3122" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        <path d="M35 24.6c2.2-1 4.6-.7 6.4.8" stroke="#4a3122" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        {/* eyes: one open, one winking */}
        <ellipse cx="26" cy="30.5" rx="2.3" ry="2.7" fill="#2b1d15" />
        <circle cx="26.8" cy="29.6" r=".8" fill="#fff" />
        <path d="M35.6 30.8c1.6 1.4 3.6 1.4 5.2 0" stroke="#2b1d15" strokeWidth="1.7" strokeLinecap="round" fill="none" />
        {/* cheeks, nose, smile */}
        <ellipse cx="22.5" cy="36.5" rx="3" ry="1.8" fill="#f08f86" opacity=".35" />
        <ellipse cx="41.5" cy="36.5" rx="3" ry="1.8" fill="#f08f86" opacity=".35" />
        <path d="M31.4 32.5c-.6 2-.4 3.2 1.2 3.4" stroke="#d58f6c" strokeWidth="1.2" strokeLinecap="round" fill="none" />
        <path d="M26.5 39.2c3.2 3.4 8.6 3.4 11.4-.4" stroke="#8e3b2c" strokeWidth="1.8" strokeLinecap="round" fill="none" />
        {/* soft highlight */}
        <ellipse cx="27" cy="22.5" rx="6" ry="3" fill="#fff" opacity=".18" />
      </g>
    </svg>
  );
}

/** The letters and colour of a person's circle (.ux-avatar). */
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join('') || '?';
export const hue = (name: string) => [...name].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 7);
