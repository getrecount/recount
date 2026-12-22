// Shared fixtures: a migrated PGlite database, a comparison-shaped trace, and
// an in-memory S3.

import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  UploadPartCommand
} from '@aws-sdk/client-s3';

import {
  portalProjects,
  portals,
  projects,
  recordSets,
  recordSetVersions,
  spans,
  teams,
  traces,
  users
} from './schema';
import type { RecordSetDefinition } from './records';
import {
  setTeamEntitlements,
  UNLIMITED_ENTITLEMENTS,
  type Features
} from './entitlements';

export type TestDb = ReturnType<typeof drizzle>;

export async function testDatabase(): Promise<{
  client: PGlite;
  db: TestDb;
  team: string;
  project: string;
  user: string;
}> {
  const client = new PGlite();
  const db = drizzle(client);
  await migrate(db, {
    migrationsFolder: path.join(import.meta.dirname, '../drizzle')
  });
  const [{ id: user }] = await db
    .insert(users)
    .values({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com'
    })
    .returning({ id: users.id });
  const [{ id: team }] = await db
    .insert(teams)
    .values({ slug: 'team', name: 'Team', owner: user })
    .returning({ id: teams.id });
  const [{ id: project }] = await db
    .insert(projects)
    .values({ slug: 'project', name: 'Project', team, timezone: 'UTC' })
    .returning({ id: projects.id });
  // No entitlements row: every feature.
  return { client, db, team, project, user };
}

// Returns the portal_projects id, which rollups, reports and views key on.
export async function createPortal(
  db: TestDb,
  input: {
    project: string;
    team: string | SQL;
    slug: string;
    metadataFilter?: unknown;
    sharedWorkflows?: string[];
    rollupsRebuildAt?: Date | null;
    rollupsRebuildFrom?: string | null;
  }
): Promise<string> {
  const [{ id: portal }] = await db
    .insert(portals)
    .values({ team: input.team, name: input.slug, slug: input.slug })
    .returning({ id: portals.id });
  const [{ id }] = await db
    .insert(portalProjects)
    .values({
      portal,
      project: input.project,
      team: input.team,
      label: input.slug,
      slug: input.slug,
      metadataFilter: input.metadataFilter ?? null,
      sharedWorkflows: input.sharedWorkflows ?? [],
      rollupsRebuildAt: input.rollupsRebuildAt ?? null,
      rollupsRebuildFrom: input.rollupsRebuildFrom ?? null
    })
    .returning({ id: portalProjects.id });
  return id;
}

// Legacy test shape: makes a team portal plus its project link, and returns the
// link's id.
type PortalValues = {
  project: string;
  team: string | SQL;
  name: string;
  slug: string;
  metadataFilter?: unknown;
  sharedWorkflows?: string[];
  rollupsRebuildAt?: Date | null;
  rollupsRebuildFrom?: string | null;
};

export async function insertPortals(
  database: unknown,
  values: PortalValues | PortalValues[]
): Promise<{ id: string }[]> {
  const db = database as TestDb;
  const ids: { id: string }[] = [];
  for (const v of [values].flat()) {
    const [{ id: portal }] = await db
      .insert(portals)
      .values({ team: v.team, name: v.name, slug: v.slug })
      .returning({ id: portals.id });
    const [link] = await db
      .insert(portalProjects)
      .values({
        portal,
        project: v.project,
        team: v.team,
        label: v.name,
        slug: v.slug,
        metadataFilter: v.metadataFilter ?? null,
        sharedWorkflows: v.sharedWorkflows ?? [],
        rollupsRebuildAt: v.rollupsRebuildAt ?? null,
        rollupsRebuildFrom: v.rollupsRebuildFrom ?? null
      })
      .returning({ id: portalProjects.id });
    ids.push(link);
  }
  return ids;
}

export async function createRecordSet(
  db: TestDb,
  project: string,
  name: string,
  definition: RecordSetDefinition
): Promise<string> {
  const [{ id }] = await db
    .insert(recordSets)
    .values({ project, name, retention: definition.retention })
    .returning({ id: recordSets.id });
  await db
    .insert(recordSetVersions)
    .values({ recordSet: id, version: 1, definition });
  return id;
}

type SpanInput = {
  order: number;
  parentOrder?: number;
  type?: (typeof spans.$inferInsert)['type'];
  name: string;
  public?: boolean;
  input?: unknown;
  output?: unknown;
  alerts?: unknown;
  durationMs?: number;
};

export async function insertTrace(
  db: TestDb,
  input: {
    project: string;
    name?: string;
    environment?: string | null;
    metadata?: Record<string, unknown> | null;
    dateCreated: Date;
    durationMs?: number;
    spans: SpanInput[];
  }
): Promise<string> {
  const [{ id }] = await db
    .insert(traces)
    .values({
      project: input.project,
      name: input.name ?? 'Postcode comparison',
      environment:
        input.environment === undefined ? 'production' : input.environment,
      metadata: input.metadata ?? null,
      durationMs: input.durationMs ?? 1200,
      dateCreated: input.dateCreated,
      dateExpires: new Date('2099-01-01T00:00:00Z')
    })
    .returning({ id: traces.id });
  for (const span of input.spans) {
    await db.insert(spans).values({
      trace: id,
      order: span.order,
      parentOrder: span.parentOrder ?? null,
      type: span.type ?? 'json',
      name: span.name,
      // Groups are never public: they're visible through their children.
      public: span.public ?? span.type !== 'group',
      input: span.input ?? null,
      output: span.output ?? null,
      alerts: span.alerts ?? null,
      durationMs: span.durationMs ?? null
    });
  }
  return id;
}

export function kvTable(rows: [string, unknown][]) {
  return { columns: ['Field', 'Value'], sections: [{ rows }] };
}

// Each plan: [id, retailer, annual cost, public].
export function comparisonSpans(
  plans: {
    id: string;
    retailer: string;
    cost: string;
    public?: boolean;
    alert?: string;
  }[]
): SpanInput[] {
  return [
    {
      order: 0,
      type: 'table',
      name: 'Current bill data',
      output: kvTable([
        ['Postcode', '0800'],
        ['State', 'NT'],
        ['Distributor', 'Power and Water']
      ])
    },
    {
      order: 1,
      type: 'table',
      name: 'Reference price',
      output: {
        columns: ['Total kWh', 'Benchmark price ($)'],
        sections: [{ rows: [[4600, '$1,850.00']] }]
      }
    },
    {
      order: 2,
      type: 'message',
      name: 'CDR plans',
      output: { text: `${plans.length} plans found in CDR`, level: 'info' }
    },
    { order: 3, type: 'group', name: 'Compared plans' },
    ...plans.map((plan, i) => ({
      order: 10 + i,
      parentOrder: 3,
      type: 'table' as const,
      name: `${plan.id} ${plan.retailer}`,
      public: plan.public ?? true,
      durationMs: 40 + i,
      alerts: plan.alert ? [{ status: 'warn', label: plan.alert }] : null,
      output: kvTable([
        ['Annual cost (incl. GST)', plan.cost],
        ['Retailer', plan.retailer]
      ])
    }))
  ];
}

export const QUOTED_PLANS: RecordSetDefinition = {
  scope: [{ field: 'name', op: 'is', value: 'Postcode comparison' }],
  grain: { kind: 'child', groupSpan: 'Compared plans' },
  retention: '2y',
  fields: [
    {
      key: 'comparison_id',
      label: 'Comparison',
      description: 'The comparison this plan was quoted in.',
      group: 'input',
      type: 'id',
      source: { kind: 'metadata', key: 'Quote ID' }
    },
    {
      key: 'client',
      label: 'Client',
      description: '',
      group: 'input',
      type: 'text',
      source: { kind: 'metadata', key: 'Client' }
    },
    {
      key: 'postcode',
      label: 'Postcode',
      description: '',
      group: 'input',
      type: 'text',
      source: {
        kind: 'table',
        span: 'Current bill data',
        row: { label: 'Postcode' }
      }
    },
    {
      key: 'ref_price',
      label: 'Reference price',
      description: '',
      group: 'input',
      type: 'money',
      source: {
        kind: 'table',
        span: 'Reference price',
        row: { index: 0 },
        column: 'Benchmark price ($)'
      }
    },
    {
      key: 'plans_found',
      label: 'Plans found',
      description: '',
      group: 'input',
      type: 'number',
      source: { kind: 'json', span: 'CDR plans', path: '/text' }
    },
    {
      key: 'plan_id',
      label: 'Plan ID',
      description: '',
      group: 'output',
      type: 'id',
      sortable: false,
      source: { kind: 'span_name', span: '$self', pattern: '^(\\S+)' }
    },
    {
      key: 'annual_cost',
      label: 'Annual cost',
      description: '',
      group: 'output',
      type: 'money',
      sortable: true,
      source: {
        kind: 'table',
        span: '$self',
        row: { label: 'Annual cost (incl. GST)' }
      }
    },
    {
      key: 'alerts',
      label: 'Alerts',
      description: '',
      group: 'output',
      type: 'text',
      source: { kind: 'builtin', field: 'alerts' }
    }
  ]
};

// Just enough S3 for archive and purge.
export class MemoryS3 {
  readonly objects = new Map<string, Buffer>();
  readonly calls: string[] = [];
  readonly uploads = new Map<string, { key: string; parts: Buffer[] }>();
  // 'throw' fails the request; 'report' lists the key as undeleted in the
  // response.
  failDeletes: 'throw' | 'report' | null = null;

  async send(command: unknown): Promise<never> {
    const name = (command as { constructor: { name: string } }).constructor
      .name;
    this.calls.push(name);
    if (command instanceof PutObjectCommand) {
      const body = command.input.Body;
      this.objects.set(
        command.input.Key!,
        Buffer.isBuffer(body) ? body : Buffer.from(String(body))
      );
      return {} as never;
    }
    if (command instanceof GetObjectCommand) {
      const object = this.objects.get(command.input.Key!);
      if (!object) {
        throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
      }
      let bytes = object;
      const range = /^bytes=(\d+)-(\d+)$/.exec(command.input.Range ?? '');
      if (range) {
        bytes = object.subarray(Number(range[1]), Number(range[2]) + 1);
      }
      return {
        Body: {
          transformToByteArray: async () => new Uint8Array(bytes),
          transformToString: async () => bytes.toString('utf8')
        }
      } as never;
    }
    if (command instanceof CreateMultipartUploadCommand) {
      const id = `upload-${this.uploads.size + 1}`;
      this.uploads.set(id, { key: command.input.Key!, parts: [] });
      return { UploadId: id } as never;
    }
    if (command instanceof UploadPartCommand) {
      const upload = this.uploads.get(command.input.UploadId!)!;
      upload.parts[command.input.PartNumber! - 1] = Buffer.from(
        command.input.Body as Buffer
      );
      return { ETag: `"${command.input.PartNumber}"` } as never;
    }
    if (command instanceof CompleteMultipartUploadCommand) {
      const upload = this.uploads.get(command.input.UploadId!)!;
      this.objects.set(upload.key, Buffer.concat(upload.parts));
      this.uploads.delete(command.input.UploadId!);
      return {} as never;
    }
    if (command instanceof AbortMultipartUploadCommand) {
      this.uploads.delete(command.input.UploadId!);
      return {} as never;
    }
    if (command instanceof ListObjectsV2Command) {
      const { Prefix = '' } = command.input;
      return {
        Contents: [...this.objects.keys()]
          .filter((Key) => Key.startsWith(Prefix))
          .map((Key) => ({ Key }))
      } as never;
    }
    if (command instanceof DeleteObjectsCommand) {
      const keys = (command.input.Delete?.Objects ?? []).map((o) => o.Key!);
      if (this.failDeletes === 'throw') {
        throw new Error('SlowDown');
      }
      if (this.failDeletes === 'report') {
        return {
          Errors: keys.map((Key) => ({ Key, Code: 'InternalError' }))
        } as never;
      }
      for (const { Key } of command.input.Delete?.Objects ?? []) {
        this.objects.delete(Key!);
      }
      return { Errors: [] } as never;
    }
    throw new Error(`MemoryS3 can't ${name}`);
  }
}

// Every feature except those switched off, without limits.
export async function setTeamFeatures(
  db: TestDb,
  team: string,
  features: Partial<Features>
): Promise<void> {
  await setTeamEntitlements(db, team, {
    ...UNLIMITED_ENTITLEMENTS,
    features: { ...UNLIMITED_ENTITLEMENTS.features, ...features }
  });
}
