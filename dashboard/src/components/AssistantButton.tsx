import { useState } from 'react';
import { Lock, Sparkles } from 'lucide-react';

import AssistantModal from './AssistantModal';
import { focusRing } from './focusRing';
import { Tooltip } from './Tooltip';
import { useTeam } from '@/contexts/TeamContext';
import { useTeamFeatures } from '@/hooks/useTeamQueries';

const GRADIENT_ID = 'assistant-sparkle-gradient';

// Openable even when the team doesn't have it (shown with a lock); the modal says so.
export default function AssistantButton({ teamId }: { teamId: string }) {
  const { myRole } = useTeam();
  const features = useTeamFeatures();
  const [open, setOpen] = useState(false);
  // Not locked while entitlements load.
  const locked = features?.mcp === false;

  return (
    <>
      <Tooltip
        side="bottom"
        label={
          locked
            ? "Your team doesn't have the MCP connector"
            : 'Ask an AI assistant about your traces'
        }
      >
        <button
          onClick={() => setOpen(true)}
          className={`flex items-center gap-1.5 rounded-control px-2.5 py-1.5 text-[13px] text-text-secondary transition-colors hover:text-text-primary ${focusRing}`}
        >
          {/* The gradient the icon's stroke points at. */}
          <svg aria-hidden width="0" height="0" className="absolute">
            <defs>
              {/* userSpaceOnUse: with each path's own box, the straight
                  strokes (zero width or height) would draw nothing. */}
              <linearGradient
                id={GRADIENT_ID}
                gradientUnits="userSpaceOnUse"
                x1="0"
                y1="0"
                x2="24"
                y2="24"
              >
                <stop offset="0%" stopColor="#60a5fa" />
                <stop offset="40%" stopColor="#a78bfa" />
                <stop offset="70%" stopColor="#f472b6" />
                <stop offset="100%" stopColor="#fbbf24" />
              </linearGradient>
            </defs>
          </svg>
          <Sparkles aria-hidden size={14} color={`url(#${GRADIENT_ID})`} />
          <span className="max-sm:sr-only">Ask AI</span>
          {locked && (
            <>
              <Lock aria-hidden size={11} className="text-text-muted" />
              <span className="sr-only">(not available)</span>
            </>
          )}
        </button>
      </Tooltip>
      <AssistantModal
        open={open}
        onClose={() => setOpen(false)}
        teamId={teamId}
        unavailable={locked}
        isAdmin={myRole === 'owner' || myRole === 'admin'}
      />
    </>
  );
}
