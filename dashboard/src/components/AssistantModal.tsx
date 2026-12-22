import { createPortal } from 'react-dom';

import { API_BASE } from '@/api/client';
import Button from './Button';
import CopyButton from './CopyButton';
import Modal from './Modal';
import UnavailableLink from './UnavailableLink';

// Assistants sign in through the API's OAuth server and land on OAuthConsentPage.
const MCP_URL = `${API_BASE}/mcp`;

const EXAMPLE_PROMPTS = [
  "Why was the quote for order 4821 so much higher than last week's?",
  'Which traces failed in production yesterday, and what do they have in common?',
  "Did p95 latency change after Tuesday's deploy?"
];

const SETUP_STEPS = [
  "In your AI assistant's settings, add a custom connector (sometimes called a remote MCP server) and paste the URL above.",
  'Sign in to Recount when it asks, and allow it. You can disconnect it any time from your account settings.',
  'Ask it about your traces. It finds the right team and project on its own.'
];

// Opens for every team; without MCP it says what it's for.
export default function AssistantModal({
  open,
  onClose,
  teamId,
  unavailable,
  isAdmin
}: {
  open: boolean;
  onClose: () => void;
  teamId: string;
  unavailable: boolean;
  isAdmin: boolean;
}) {
  // Portalled out, or the Sidebar's stacking context puts the sticky header
  // above the backdrop.
  return createPortal(
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="AI Assistant"
      description="Connect an AI assistant to Recount and ask why something happened, without digging through spans yourself."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {unavailable && isAdmin && (
            <UnavailableLink teamSlug={teamId} onClick={onClose} />
          )}
        </>
      }
    >
      <div className="flex flex-col gap-6">
        {unavailable && (
          <div className="rounded-control border border-accent/30 bg-accent/5 px-4 py-3">
            <p className="text-sm font-medium text-text-primary">
              Your team doesn&apos;t have the MCP connector
            </p>
            <p className="mt-1 text-sm text-text-muted">
              {isAdmin
                ? "Without it, an AI assistant can't be connected to this team's traces."
                : 'Ask a team owner or admin about adding it.'}
            </p>
          </div>
        )}

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-text-primary">
            Ask things like
          </h3>
          <ul className="flex flex-col gap-1.5">
            {EXAMPLE_PROMPTS.map((prompt) => (
              <li
                key={prompt}
                className="rounded-control border border-border bg-bg-elevated px-3 py-2 text-sm text-text-secondary"
              >
                &ldquo;{prompt}&rdquo;
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-medium text-text-primary">
            Connect your assistant
          </h3>
          <div className="flex items-center gap-2 rounded-control border border-border bg-bg-elevated px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-sm text-text-primary">
              {MCP_URL}
            </code>
            <CopyButton text={MCP_URL} aria-label="Copy MCP server URL" />
          </div>
          <ol className="flex flex-col gap-2.5">
            {SETUP_STEPS.map((step, i) => (
              <li key={step} className="flex gap-3 text-sm text-text-secondary">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-control bg-accent/15 text-[11px] font-medium text-accent">
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </section>

        <p className="text-xs text-text-muted">
          Access is read-only: the assistant sees the same projects you do, and
          can look up traces and daily summaries but never change, delete or
          record anything.
        </p>
      </div>
    </Modal>,
    document.body
  );
}
