import PortalBrandMark from '@/components/PortalBrandMark';
import { buildPortalBrandingStyle } from '@/contexts/PortalBrandingContext';
import type { Portal } from '@/types/projectMember';

// Decorative: the portal's name is always given beside it.
export default function PortalBrandStrip({
  portal,
  logoUrl,
  size,
  className
}: {
  portal: Portal;
  logoUrl: string | null;
  size?: 'sm' | 'md';
  className: string;
}) {
  const { brandMode, style } = buildPortalBrandingStyle(portal.branding);
  return (
    <div
      aria-hidden
      className={`${brandMode} relative flex items-center justify-center bg-bg-base ${className}`}
      style={style}
    >
      <div className="pointer-events-none">
        <PortalBrandMark
          logo={logoUrl}
          title={portal.name}
          accent={portal.branding?.accent}
          size={size}
        />
      </div>
      <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent opacity-80" />
    </div>
  );
}
