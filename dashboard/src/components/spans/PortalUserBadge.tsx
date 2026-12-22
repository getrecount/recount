import { Users } from 'lucide-react';

import { Tooltip } from '@/components/Tooltip';

export function PortalUserBadge() {
  return (
    <Tooltip label="Visible to portal users" side="top">
      <Users
        size={14}
        className="shrink-0 text-info"
        role="img"
        aria-label="Visible to portal users"
      />
    </Tooltip>
  );
}
