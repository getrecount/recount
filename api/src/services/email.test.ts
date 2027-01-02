// The email provider is stubbed; emails are really rendered.

import {
  describe,
  test,
  expect,
  vi,
  beforeEach,
  afterEach,
  onTestFinished
} from 'vitest';
import type { DeliveryPayload } from 'reports';

import { setPlugins } from '@/plugins';

const send = vi.hoisted(() =>
  vi.fn(async () => ({ data: { id: 'email-1' }, error: null }) as unknown)
);
vi.mock('./mailTransport', () => ({ sendEmail: send }));

vi.stubEnv('DASHBOARD_URL', 'https://app.recount.example.org');
const {
  fromTeam,
  reportUrl,
  sendAlertEmail,
  sendEnvironmentPurgeCodeEmail,
  sendReportDelivery
} = await import('./email');

const base = {
  reportId: 'rep-1',
  teamSlug: 'northwind',
  projectSlug: 'acme',
  portalSlug: 'client',
  portalProjectSlug: 'payments',
  teamName: 'Northwind',
  subject: 'Acme Corp',
  title: 'Monthly health report',
  period: 'September 2026'
};

const ready: DeliveryPayload = {
  ...base,
  attentionCount: 1,
  attention: [
    {
      severity: 'critical',
      title: 'Invoice processing',
      detail: 'Failure rate 6.1%, over 5%'
    }
  ]
};

type Sent = [
  { from: string; to: string; subject: string; html: string },
  { idempotencyKey: string }
];
const sent = () => send.mock.calls[0] as unknown as Sent;

beforeEach(() => {
  send.mockClear();
});

describe('report email links', () => {
  test('open the dashboard for a team member, the portal for a client', () => {
    expect(reportUrl(ready, 'team')).toBe(
      'https://app.recount.example.org/northwind/acme/reports/rep-1'
    );
    expect(reportUrl(ready, 'portal')).toBe(
      'https://northwind.recount.example.org/client/payments/reports/rep-1'
    );
  });

  test("open the portal's home for an email queued without the project", () => {
    expect(reportUrl({ ...ready, portalProjectSlug: null }, 'portal')).toBe(
      'https://northwind.recount.example.org/client'
    );
    // A team member's link is the project's, whatever the portal calls it.
    expect(reportUrl({ ...ready, portalProjectSlug: null }, 'team')).toBe(
      'https://app.recount.example.org/northwind/acme/reports/rep-1'
    );
  });

  test('open the portal on the host a plugin gives it', () => {
    expect(reportUrl(ready, 'portal', 'portals.northwind.com')).toBe(
      'https://portals.northwind.com/client/payments/reports/rep-1'
    );
    // Never for a team member, who reads it in the dashboard.
    expect(reportUrl(ready, 'team', 'portals.northwind.com')).toBe(
      'https://app.recount.example.org/northwind/acme/reports/rep-1'
    );
  });

  test("look the team's portal host up when sending", async () => {
    setPlugins([
      {
        name: 'domains',
        portalHosts: {
          teamForHostname: async () => null,
          hostnameForTeam: async (slug) =>
            slug === 'northwind' ? 'portals.northwind.com' : null
        }
      }
    ]);
    onTestFinished(() => setPlugins([]));
    await sendReportDelivery({
      id: 'delivery-1',
      email: 'client@acme.com',
      audience: 'portal',
      payload: ready
    });
    expect(sent()[0].html).toContain(
      'https://portals.northwind.com/client/payments/reports/rep-1'
    );
  });
});

describe('sendReportDelivery', () => {
  test("tells whoever asked that their export is ready, from the portal's team", async () => {
    await sendReportDelivery({
      id: 'delivery-3',
      email: 'client@example.com',
      audience: 'portal',
      payload: {
        ...base,
        title: 'By retailer',
        attentionCount: 0,
        attention: [],
        export: { rows: 18422, traces: 3104 }
      }
    });
    const [message] = sent();
    expect(message).toMatchObject({
      from: '"Northwind via Recount" <noreply@recount.example.org>',
      to: 'client@example.com',
      subject: 'By retailer is ready to download'
    });
    expect(message.html).toContain('18,422 records from 3,104 traces');
    expect(message.html).toContain('/client/payments/reports/rep-1');
  });

  test("lists a team member's attention items, keyed so a retry can't send twice", async () => {
    await sendReportDelivery({
      id: 'delivery-1',
      email: 'ada@example.com',
      audience: 'team',
      payload: ready
    });
    const [message, options] = sent();
    expect(message).toMatchObject({
      from: 'Recount <noreply@recount.example.org>',
      to: 'ada@example.com',
      subject: 'Monthly health report for September 2026: 1 to review'
    });
    expect(message.html).toContain('Invoice processing');
    expect(message.html).toContain('Failure rate 6.1%, over 5%');
    expect(message.html).toContain(
      'https://app.recount.example.org/northwind/acme/reports/rep-1'
    );
    expect(options).toEqual({ idempotencyKey: 'report-delivery/delivery-1' });
  });

  test('gives a client the count and a link to their portal, from the team', async () => {
    await sendReportDelivery({
      id: 'delivery-2',
      email: 'client@example.com',
      audience: 'portal',
      payload: { ...ready, attention: [] }
    });
    const [message] = sent();
    expect(message.from).toBe(
      '"Northwind via Recount" <noreply@recount.example.org>'
    );
    expect(message.html).toContain('1 item needs attention');
    expect(message.html).not.toContain('Invoice processing');
    expect(message.html).toContain(
      'https://northwind.recount.example.org/client/payments/reports/rep-1'
    );
  });

  test("quotes the team's name, so punctuation in it can't break the address", () => {
    expect(fromTeam('Acme, Inc.')).toBe(
      '"Acme, Inc. via Recount" <noreply@recount.example.org>'
    );
    expect(fromTeam('The "Best" Team \\ Co')).toBe(
      '"The \\"Best\\" Team \\\\ Co via Recount" <noreply@recount.example.org>'
    );
  });

  test('throws when the provider refuses it, so it is retried', async () => {
    send.mockResolvedValueOnce({
      data: null,
      error: { name: 'validation_error', message: 'Invalid `to` field' }
    });
    await expect(
      sendReportDelivery({
        id: 'delivery-4',
        email: 'not-an-email',
        audience: 'team',
        payload: ready
      })
    ).rejects.toThrow('validation_error: Invalid `to` field');
  });
});

describe('who runs Recount, at the foot of its emails', () => {
  afterEach(() => setPlugins([]));

  const deliver = (audience: 'team' | 'portal') =>
    sendReportDelivery({
      id: 'delivery-5',
      email: 'ada@example.com',
      audience,
      payload: ready
    });

  test("names a plugin's operator, and where to write for help", async () => {
    setPlugins([
      {
        name: 'operator',
        operator: { name: 'Acme Hosting Ltd', supportEmail: 'help@acme.test' }
      }
    ]);
    await deliver('team');
    const { html } = sent()[0];
    expect(html).toContain('Sent from Acme Hosting Ltd');
    expect(html).toContain('mailto:help@acme.test');
  });

  test('names no one without one', async () => {
    await deliver('team');
    expect(sent()[0].html).not.toContain('Sent from');
  });

  test("leaves it out of a client's email, which comes from the team", async () => {
    setPlugins([
      {
        name: 'operator',
        operator: { name: 'Acme Hosting Ltd', supportEmail: 'help@acme.test' }
      }
    ]);
    await deliver('portal');
    expect(sent()[0].html).not.toContain('Acme Hosting Ltd');
  });
});

describe('sendEnvironmentPurgeCodeEmail', () => {
  const purge = {
    email: 'avery@example.com',
    code: '482913',
    environment: 'staging',
    projectName: 'Invoices',
    teamName: 'Northwind'
  };

  test('says plainly what the code does, and what it deletes', async () => {
    await sendEnvironmentPurgeCodeEmail(purge);

    const [message] = send.mock.calls[0] as unknown as [
      { from: string; to: string; subject: string; html: string }
    ];
    expect(message.from).toBe('Recount <noreply@recount.example.org>');
    expect(message.to).toBe('avery@example.com');
    expect(message.subject).toBe('482913 is your code to purge staging');
    expect(message.html).toContain('482913');
    expect(message.html).toContain(
      'permanently delete every trace in the staging environment of Invoices (Northwind)'
    );
    expect(message.html).toContain('share it with anyone');
  });

  test("throws when the provider refuses it: there's no confirming without it", async () => {
    send.mockResolvedValueOnce({
      data: null,
      error: { name: 'validation_error', message: 'Invalid `to` field' }
    });
    await expect(sendEnvironmentPurgeCodeEmail(purge)).rejects.toThrow(
      'Purge code email not sent: Invalid `to` field'
    );
  });
});

describe('alert emails', () => {
  const item = {
    issueId: 'issue-1',
    kind: 'alert' as const,
    level: 'error' as const,
    label: 'Stock feed is out of date: Globex',
    name: 'Stock sync',
    environment: 'production',
    reason: 'new' as const,
    runs: 1
  };
  const payload = {
    teamSlug: 'northwind',
    projectSlug: 'acme',
    projectName: 'Acme',
    items: [item],
    total: 1
  };

  test('one issue: named in the subject, and linked', async () => {
    await sendAlertEmail({ id: 'e1', email: 'ada@example.com', payload });
    const [email, options] = sent();
    expect(email.subject).toBe('Stock feed is out of date: Globex in Acme');
    expect(email.html).toContain(
      'https://app.recount.example.org/northwind/acme/issues/issue-1'
    );
    expect(options).toEqual({ idempotencyKey: 'alert-email/e1' });
  });

  test("keeps a label's line breaks out of the subject", async () => {
    await sendAlertEmail({
      id: 'e4',
      email: 'ada@example.com',
      payload: { ...payload, items: [{ ...item, label: 'Late:\r\n2 days' }] }
    });
    expect(sent()[0].subject).toBe('Late: 2 days in Acme');
  });

  test('several: counted, including those not listed', async () => {
    await sendAlertEmail({
      id: 'e2',
      email: 'ada@example.com',
      payload: { ...payload, total: 12 }
    });
    expect(sent()[0].subject).toBe('12 issues in Acme');
  });

  test('throws when refused, so it is retried', async () => {
    send.mockResolvedValueOnce({
      data: null,
      error: { name: 'rate_limit_exceeded', message: 'Too many requests' }
    });
    await expect(
      sendAlertEmail({ id: 'e3', email: 'ada@example.com', payload })
    ).rejects.toThrow('rate_limit_exceeded');
  });
});
