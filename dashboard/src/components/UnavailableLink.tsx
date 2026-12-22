import { Link } from '@tanstack/react-router';

import { buttonClassName } from './Button';
import { unavailableLink } from '@/plugins';

// Renders nothing unless a plugin provides a link.
export default function UnavailableLink({
  teamSlug,
  variant = 'primary',
  onClick
}: {
  teamSlug: string;
  variant?: 'primary' | 'secondary';
  onClick?: () => void;
}) {
  const link = unavailableLink(teamSlug);
  if (!link) {
    return null;
  }
  return (
    <Link
      to={link.to as '/'}
      onClick={onClick}
      className={buttonClassName(variant)}
    >
      {link.label}
    </Link>
  );
}
