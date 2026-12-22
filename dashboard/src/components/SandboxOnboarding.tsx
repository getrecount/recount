import { useState } from 'react';
import { useAuth } from '@/auth';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Highlight } from 'prism-react-renderer';
import { ArrowUpRight, Plus } from 'lucide-react';

import Button from './Button';
import CopyButton from './CopyButton';
import ErrorMessage from './ErrorMessage';
import SegmentedControl from './SegmentedControl';
import { createApiKey, getApiKeys } from '@/api/keys';
import { queryKeys } from '@/api/queryKeys';
import { useTeam } from '@/contexts/TeamContext';
import type { ApiKey, CreatedApiKey } from '@/types/apiKey';
import { codeTheme } from '@/utils/codeTheme';
import { DOCS_URL } from '@/config';

type Sdk = 'node' | 'python';

// Matches each SDK's docs page.
const sdks: Record<
  Sdk,
  { install: string; trace: string; language: string; docs: string }
> = {
  node: {
    install: 'npm install @refactorlabs/recount',
    language: 'tsx',
    trace: `import recount from '@refactorlabs/recount';

await recount.startTrace('My first trace', async () => {
  recount.addSpan('json', 'Result', { output: { answer: 42 } });
});`,
    docs: `${DOCS_URL}/node`
  },
  python: {
    install: 'pip install recount-sdk',
    language: 'python',
    trace: `import recount

with recount.trace("My first trace"):
    recount.add_span("json", "Result", output={"answer": 42})`,
    docs: `${DOCS_URL}/python`
  }
};

// Lighter than a CodeBlock, for a few lines to copy.
function Snippet({ code, language }: { code: string; language: string }) {
  return (
    <div className="relative rounded-control bg-bg-input ring-1 ring-border">
      <Highlight theme={codeTheme} code={code} language={language}>
        {({ tokens, getLineProps, getTokenProps }) => (
          <pre className="overflow-x-auto px-4 py-3 pr-10 font-mono text-[13px] leading-relaxed text-text-secondary">
            {tokens.map((line, i) => (
              <div key={i} {...getLineProps({ line })}>
                {line.map((token, j) => (
                  <span key={j} {...getTokenProps({ token })} />
                ))}
              </div>
            ))}
          </pre>
        )}
      </Highlight>
      <CopyButton
        text={code}
        aria-label="Copy"
        className="absolute right-2.5 top-2.5 rounded p-1 text-text-muted transition-colors hover:bg-text-primary/[0.06] hover:text-text-primary"
      />
    </div>
  );
}

function Step({
  n,
  title,
  children
}: {
  n: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 gap-y-2">
      <span className="flex h-6 w-6 items-center justify-center rounded-control bg-text-primary/[0.06] text-xs font-medium tabular-nums text-text-secondary">
        {n}
      </span>
      <p className="self-center text-sm font-medium text-text-primary">
        {title}
      </p>
      <div className="col-start-2 flex flex-col gap-3 text-sm text-text-muted">
        {children}
      </div>
    </li>
  );
}

// A new key's secret is only shown once, so it stays on screen (and in the
// snippet) until the page is left.
function KeyStep({
  teamId,
  projectSlug,
  created,
  onCreated
}: {
  teamId: string;
  projectSlug: string;
  created: CreatedApiKey | null;
  onCreated: (key: CreatedApiKey) => void;
}) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const { myRole } = useTeam();
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(false);
  const canManageKeys =
    myRole === 'owner' || myRole === 'admin' || myRole === 'developer';

  const keysQuery = useQuery({
    queryKey: queryKeys.apiKeys(teamId, projectSlug),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getApiKeys(token, teamId, projectSlug, signal);
    },
    enabled: canManageKeys
  });

  async function create() {
    setCreating(true);
    setCreateError(false);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const key = await createApiKey(
        token,
        teamId,
        projectSlug,
        'Sandbox',
        true
      );
      queryClient.setQueryData(
        queryKeys.apiKeys(teamId, projectSlug),
        (prev: ApiKey[] | undefined) => [...(prev ?? []), key]
      );
      onCreated(key);
    } catch {
      setCreateError(true);
    } finally {
      setCreating(false);
    }
  }

  if (!canManageKeys) {
    return (
      <p>
        Ask a project admin or developer for a sandbox API key - one made with
        "Sandbox key" ticked.
      </p>
    );
  }

  if (created) {
    return (
      <>
        <div className="flex items-center gap-2 rounded-control bg-bg-input px-3 py-2 ring-1 ring-border">
          <span className="min-w-0 flex-1 break-all font-mono text-xs text-text-primary">
            {created.raw}
          </span>
          <CopyButton text={created.raw} />
        </div>
        <p className="text-xs text-warning">
          Copy it now - it won't be shown again.
        </p>
      </>
    );
  }

  const existing = (keysQuery.data ?? []).filter((k) => k.sandbox);
  return (
    <>
      <p>
        {existing.length > 0
          ? `This project already has ${existing.length === 1 ? 'a sandbox key' : `${existing.length} sandbox keys`} (${existing.map((k) => k.name).join(', ')}). Use it, or make a fresh one to copy.`
          : 'A sandbox key sends traces here instead of to your live data. Its secret is shown once, so copy it when it appears.'}
      </p>
      <div>
        <Button
          variant={existing.length > 0 ? 'secondary' : 'primary'}
          loading={creating}
          disabled={keysQuery.isPending}
          onClick={create}
        >
          <Plus size={14} />
          Create sandbox key
        </Button>
      </div>
      {createError && (
        <ErrorMessage message="Couldn't create a key. Try again, or make one in Project settings." />
      )}
    </>
  );
}

function DocLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      className="group flex items-center justify-between gap-2 rounded-control py-1.5 text-sm text-text-secondary transition-colors hover:text-text-primary"
    >
      {children}
      <ArrowUpRight
        size={14}
        className="shrink-0 text-text-muted transition-colors group-hover:text-accent"
      />
    </a>
  );
}

// Shown in an empty sandbox while the page watches for a first trace.
export default function SandboxOnboarding({
  teamId,
  projectSlug
}: {
  teamId: string;
  projectSlug: string;
}) {
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [sdk, setSdk] = useState<Sdk>('node');
  const { install, trace, language, docs } = sdks[sdk];
  const setup = `${install}
export RECOUNT_API_KEY=${created?.raw ?? 'your_sandbox_key'}`;

  return (
    <section className="card grid w-full max-w-5xl lg:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="flex min-w-0 flex-col gap-6 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold text-text-primary">
              Send your first sandbox trace
            </h2>
            <p className="text-sm text-text-muted">
              Try your integration here before it touches live data.
            </p>
          </div>
          <SegmentedControl
            label="SDK"
            segments={[
              { value: 'node', label: 'Node.js' },
              { value: 'python', label: 'Python' }
            ]}
            value={sdk}
            onChange={setSdk}
          />
        </div>

        <ol className="flex flex-col gap-6">
          <Step n={1} title="Get a sandbox key">
            <KeyStep
              teamId={teamId}
              projectSlug={projectSlug}
              created={created}
              onCreated={setCreated}
            />
          </Step>
          <Step n={2} title="Install the SDK and set the key">
            <Snippet code={setup} language="bash" />
          </Step>
          <Step n={3} title="Wrap some work in a trace">
            <Snippet code={trace} language={language} />
          </Step>
        </ol>

        <div className="flex items-center gap-2.5 border-t border-border pt-4 text-sm text-text-secondary">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
          </span>
          Waiting for your first trace - it'll show up here on its own.
        </div>
      </div>

      <aside className="flex flex-col gap-6 border-border p-6 max-lg:border-t lg:border-l">
        <div className="flex flex-col gap-1">
          <h3 className="pb-1 text-xs font-medium text-text-muted">Docs</h3>
          <DocLink href={`${docs}/getting-started`}>Getting started</DocLink>
          <DocLink href={`${docs}/traces`}>Traces & spans</DocLink>
          <DocLink href={`${docs}/alerts`}>Alerts</DocLink>
          <DocLink href={`${docs}/redaction`}>Redaction</DocLink>
        </div>
        <div className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-text-muted">
            When you go live
          </h3>
          <p className="text-sm text-text-secondary">
            Swap in a live key - nothing else changes. Live traces show under
            Traces and count toward your quota.
          </p>
        </div>
      </aside>
    </section>
  );
}
