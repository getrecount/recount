import { API_BASE } from '@/api/client';
import type { Lookup } from '@/api/lookups';
import CopyButton from '@/components/CopyButton';
import LookupTest from './LookupTest';

// What a fetch lookup's endpoints verify requests with: Recount's keys and
// each URL's audience.
const LOOKUP_JWKS_URL = `${API_BASE}/.well-known/jwks.json`;

// Any origin: the token authenticates the request and no cookies are sent.
const CORS_HEADERS = [
  'Access-Control-Allow-Origin: *',
  'Access-Control-Allow-Methods: GET',
  'Access-Control-Allow-Headers: Authorization',
  'Access-Control-Max-Age: 600'
].join('\n');

function Copyable({ label, text }: { label: string; text: string }) {
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center rounded-control border border-border bg-bg-input px-3">
      <span className="flex-1 truncate font-mono text-xs text-text-secondary">
        {text}
      </span>
      <CopyButton text={text} aria-label={label} />
    </div>
  );
}

export default function LookupSetup({
  teamSlug,
  projectSlug,
  lookup
}: {
  teamSlug: string;
  projectSlug: string;
  lookup: Lookup;
}) {
  const hasEnvironments = lookup.environmentUrls.length > 0;
  const targets = [
    {
      key: lookup.id,
      name: hasEnvironments ? 'Other environments' : null,
      tracesFrom: hasEnvironments ? 'other environments' : undefined,
      audience: lookup.audience,
      environment: undefined
    },
    ...lookup.environmentUrls.map((u) => ({
      key: u.id,
      name: u.environment,
      tracesFrom: u.environment,
      audience: u.audience,
      environment: u.environment
    }))
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-text-secondary">Keys</p>
        <Copyable label="Copy keys URL" text={LOOKUP_JWKS_URL} />
        <p className="text-xs text-text-muted">
          Each request has a token in its Authorization header. Your endpoint
          checks it was signed with one of these keys and is for its audience.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-text-secondary">
          Requests from browsers
        </p>
        <p className="text-xs text-text-muted">
          The viewer's browser sends each request, so the record never passes
          through Recount, and your endpoint only has to be reachable by the
          people who open it. It has to allow requests from other sites (CORS):
          answer <span className="font-mono">OPTIONS</span> without checking for
          a token, and send these headers.
        </p>
        <pre className="overflow-x-auto rounded-control border border-border bg-bg-input px-3 py-2 font-mono text-xs text-text-secondary">
          {CORS_HEADERS}
        </pre>
      </div>

      {targets.map((target) => (
        <section
          key={target.key}
          aria-label={target.name ?? 'Audience'}
          className="flex flex-col gap-2"
        >
          <p className="text-sm font-medium text-text-secondary">
            {target.name ? (
              <>
                Audience{' '}
                <span className="label-mono text-text-muted">
                  {target.name}
                </span>
              </>
            ) : (
              'Audience'
            )}
          </p>
          {target.audience && (
            <Copyable
              label={
                target.name
                  ? `Copy audience for ${target.name}`
                  : 'Copy audience'
              }
              text={target.audience}
            />
          )}
          <LookupTest
            teamSlug={teamSlug}
            projectSlug={projectSlug}
            lookupId={lookup.id}
            keys={[lookup.metadataKey, ...lookup.otherKeys]}
            environment={target.environment}
            tracesFrom={target.tracesFrom}
          />
        </section>
      ))}
    </div>
  );
}
