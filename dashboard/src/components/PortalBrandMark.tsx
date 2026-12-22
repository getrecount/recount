import { useState } from 'react';

import { isLightColor } from '@/utils/color';
import { monogramLetter } from '@/utils/monogram';

type PortalBrandMarkProps = {
  logo: string | null | undefined;
  title: string | null | undefined;
  accent: string | null | undefined;
  // sm shows the logo or just the monogram.
  size?: 'sm' | 'md' | 'lg';
};

// Falls back to the name beside a monogram when there's no logo or it fails to load.
export default function PortalBrandMark({
  logo,
  title,
  accent,
  size = 'md'
}: PortalBrandMarkProps) {
  const lg = size === 'lg';
  const sm = size === 'sm';
  const [failed, setFailed] = useState<string | null>(null);
  if (logo && failed !== logo) {
    return (
      <img
        src={logo}
        onError={() => setFailed(logo)}
        alt={title ?? ''}
        className={`w-auto shrink-0 object-contain ${lg ? 'h-10 max-w-60' : sm ? 'h-5 max-w-20' : 'h-7 max-w-44 object-left'}`}
      />
    );
  }
  if (!title) {
    return null;
  }
  const monogramText = !accent
    ? 'text-text-inverse'
    : isLightColor(accent)
      ? 'text-black'
      : 'text-white';
  if (sm) {
    return (
      <span
        aria-hidden
        className={`flex size-6 shrink-0 items-center justify-center rounded-control bg-accent text-[11px] font-semibold ${monogramText}`}
      >
        {monogramLetter(title)}
      </span>
    );
  }
  return (
    <span
      className={`flex min-w-0 shrink-0 items-center ${lg ? 'gap-3' : 'gap-2.5'}`}
    >
      <span
        aria-hidden
        className={`flex items-center justify-center bg-accent font-semibold ${lg ? 'size-10 rounded-surface text-base' : 'size-7 rounded-control text-xs'} ${monogramText}`}
      >
        {monogramLetter(title)}
      </span>
      <span
        className={`truncate font-semibold tracking-tight text-text-primary ${lg ? 'max-w-72 text-xl' : 'max-w-48 text-[15px]'}`}
      >
        {title}
      </span>
    </span>
  );
}
