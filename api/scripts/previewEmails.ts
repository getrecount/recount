// Renders every email with sample data into a browsable index.html:
//
//   pnpm --filter api preview-emails [out-dir]
//   open api/email-previews/index.html
//
// Nothing is sent.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { render } from '@react-email/render';

import InvitationEmail, { invitationSubject } from '@/emails/InvitationEmail';
import ProjectInviteEmail, {
  projectInviteSubject
} from '@/emails/ProjectInviteEmail';
import ReportReadyEmail, {
  reportReadySubject
} from '@/emails/ReportReadyEmail';
import ExportReadyEmail, {
  exportReadySubject
} from '@/emails/ExportReadyEmail';
import AlertEmail, { alertSubject } from '@/emails/AlertEmail';
import SignInCodeEmail, { signInCodeSubject } from '@/emails/SignInCodeEmail';
import EnvironmentPurgeCodeEmail, {
  environmentPurgeCodeSubject
} from '@/emails/EnvironmentPurgeCodeEmail';

const LOGO_URL = pathToFileURL(
  path.resolve(import.meta.dirname, '../../dashboard/public/email-logo.png')
).href;

type Preview = {
  name: string;
  description: string;
  from: string;
  subject: string;
  element: React.ReactElement;
};

const report = {
  title: 'Monthly report',
  subject: 'Harbour & Pine',
  period: 'September 2026',
  teamName: 'Northwind Automation',
  reportUrl: 'https://example.com/reports/1'
};

const attention = [
  {
    severity: 'critical' as const,
    title: 'Invoice processing is failing',
    detail: '34% of runs failed (118 of 347), up from 2% last period.'
  },
  {
    severity: 'warn' as const,
    title: 'Support triage is slower',
    detail: 'Median duration 41s, up from 18s last period.'
  },
  {
    severity: 'info' as const,
    title: 'Price scan has gone quiet',
    detail: 'No runs since 18 September.'
  }
];

const alertItems = [
  {
    issueId: '1',
    kind: 'alert' as const,
    level: 'error' as const,
    label: 'Stock feed is out of date: Globex',
    name: 'Stock sync',
    environment: 'production',
    reason: 'new' as const,
    runs: 1,
    url: 'https://example.com/issues/1'
  },
  {
    issueId: '4',
    kind: 'alert' as const,
    level: 'error' as const,
    label: 'Stock feed is out of date: Initech',
    name: 'Stock sync',
    environment: 'production',
    reason: 'returned' as const,
    runs: 38,
    url: 'https://example.com/issues/4'
  },
  {
    issueId: '2',
    kind: 'ingest' as const,
    level: 'error' as const,
    label: 'Traces are being rejected',
    name: 'Invoice processing',
    environment: null,
    reason: 'reopened' as const,
    runs: 1204,
    url: 'https://example.com/issues/2'
  },
  {
    issueId: '3',
    kind: 'alert' as const,
    level: 'warn' as const,
    label: 'Response due within 5 days',
    name: 'Complaints',
    environment: 'production',
    reason: null,
    runs: 6,
    url: 'https://example.com/issues/3'
  }
];

const alerts = {
  projectName: 'Harbour & Pine',
  issuesUrl: 'https://example.com/issues',
  logoUrl: LOGO_URL
};

const PREVIEWS: Preview[] = [
  {
    name: 'alert',
    description: 'One issue, to someone on an alert rule.',
    from: 'Recount',
    subject: alertSubject({
      ...alerts,
      items: alertItems.slice(0, 1),
      total: 1
    }),
    element: AlertEmail({ ...alerts, items: alertItems.slice(0, 1), total: 1 })
  },
  {
    name: 'alert-several',
    description: 'Several issues at once, more than are listed.',
    from: 'Recount',
    subject: alertSubject({ ...alerts, items: alertItems, total: 14 }),
    element: AlertEmail({ ...alerts, items: alertItems, total: 14 })
  },
  {
    name: 'sign-in-code',
    description: 'The code to sign in with.',
    from: 'Recount',
    subject: signInCodeSubject('482913'),
    element: SignInCodeEmail({ code: '482913', logoUrl: LOGO_URL })
  },
  {
    name: 'sign-in-code-portal',
    description: 'The code to sign in to a portal with, in the team’s name.',
    from: 'Northwind Automation via Recount',
    subject: signInCodeSubject('482913', 'Harbour & Pine'),
    element: SignInCodeEmail({ code: '482913', signingInTo: 'Harbour & Pine' })
  },
  {
    name: 'environment-purge-code',
    description: 'The code a team owner or admin confirms a purge with.',
    from: 'Recount',
    subject: environmentPurgeCodeSubject('482913', 'staging'),
    element: EnvironmentPurgeCodeEmail({
      code: '482913',
      environment: 'staging',
      projectName: 'Invoice processing',
      teamName: 'Northwind Automation',
      logoUrl: LOGO_URL
    })
  },
  {
    name: 'team-invitation',
    description: 'Invited to join a team.',
    from: 'Recount',
    subject: invitationSubject('Northwind Automation'),
    element: InvitationEmail({
      teamName: 'Northwind Automation',
      inviterName: 'Sam Carter',
      role: 'developer',
      inviteUrl: 'https://example.com/-/invite/token',
      logoUrl: LOGO_URL
    })
  },
  {
    name: 'project-invite',
    description: 'Invited to a single project.',
    from: 'Recount',
    subject: projectInviteSubject('Sam Carter', 'Harbour & Pine'),
    element: ProjectInviteEmail({
      portalName: 'Harbour & Pine',
      inviterName: 'Sam Carter',
      accessUrl: 'https://example.com/-/project-invite/token',
      logoUrl: LOGO_URL
    })
  },
  {
    name: 'report-team',
    description: 'Scheduled report, to a team member: the items themselves.',
    from: 'Recount',
    subject: reportReadySubject({
      ...report,
      attentionCount: attention.length
    }),
    element: ReportReadyEmail({
      ...report,
      audience: 'team',
      attentionCount: attention.length,
      attention,
      logoUrl: LOGO_URL
    })
  },
  {
    name: 'report-team-clear',
    description: 'Scheduled report, to a team member, nothing to review.',
    from: 'Recount',
    subject: reportReadySubject({ ...report, attentionCount: 0 }),
    element: ReportReadyEmail({
      ...report,
      audience: 'team',
      attentionCount: 0,
      attention: [],
      logoUrl: LOGO_URL
    })
  },
  {
    name: 'report-portal',
    description:
      'Scheduled report, to a portal member: just the count, in the team’s name.',
    from: `${report.teamName} via Recount`,
    subject: reportReadySubject({
      ...report,
      attentionCount: attention.length
    }),
    element: ReportReadyEmail({
      ...report,
      audience: 'portal',
      attentionCount: attention.length,
      attention: []
    })
  },
  {
    name: 'export-portal',
    description:
      'A large export is ready, to the portal member who asked for it.',
    from: `${report.teamName} via Recount`,
    subject: exportReadySubject({ title: 'By retailer' }),
    element: ExportReadyEmail({
      ...report,
      title: 'By retailer',
      audience: 'portal',
      rows: 18422,
      traces: 3104
    })
  }
];

function indexHtml(previews: (Preview & { file: string })[]) {
  const escape = (s: string) =>
    s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const items = previews
    .map(
      (p) => `
      <a href="${escape(p.file)}" target="email" data-from="${escape(p.from)}" data-subject="${escape(p.subject)}">
        <strong>${escape(p.name)}</strong>
        <span>${escape(p.description)}</span>
      </a>`
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Email previews</title>
<style>
  body { margin: 0; display: flex; height: 100vh; font: 14px/1.4 system-ui, sans-serif; color: #16181d; background: #f4f5f7; }
  nav { width: 300px; overflow-y: auto; padding: 12px 16px; border-right: 1px solid #d5d9e0; background: #fff; }
  h1 { font-size: 16px; margin: 4px 0 12px; }
  nav a { display: block; padding: 6px 8px; margin: 0 -8px 4px; border-radius: 6px; color: inherit; text-decoration: none; }
  nav a span { display: block; color: #4a505c; font-size: 12px; }
  nav a.active { background: #e8edf5; }
  main { flex: 1; display: flex; flex-direction: column; }
  header { padding: 10px 16px; border-bottom: 1px solid #d5d9e0; background: #fff; font-size: 13px; }
  header div { color: #4a505c; }
  header b { color: #16181d; }
  .widths { float: right; }
  .widths button { font: inherit; font-size: 12px; margin-left: 4px; }
  .frame { flex: 1; display: flex; justify-content: center; overflow: auto; }
  iframe { width: 100%; height: 100%; border: 0; background: #fff; }
</style>
</head>
<body>
<nav>
  <h1>Email previews</h1>
  ${items}
</nav>
<main>
  <header>
    <span class="widths">
      <button data-width="100%">Desktop</button><button data-width="375px">Mobile</button>
    </span>
    <div>From: <b id="from"></b></div>
    <div>Subject: <b id="subject"></b></div>
  </header>
  <div class="frame"><iframe name="email"></iframe></div>
</main>
<script>
  const iframe = document.querySelector('iframe');
  function select(a) {
    document.querySelector('nav a.active')?.classList.remove('active');
    a.classList.add('active');
    document.getElementById('from').textContent = a.dataset.from;
    document.getElementById('subject').textContent = a.dataset.subject;
  }
  for (const a of document.querySelectorAll('nav a')) {
    a.addEventListener('click', () => select(a));
  }
  for (const b of document.querySelectorAll('[data-width]')) {
    b.addEventListener('click', () => { iframe.style.width = b.dataset.width; });
  }
  const first = document.querySelector('nav a');
  if (first) { select(first); iframe.src = first.getAttribute('href'); }
</script>
</body>
</html>
`;
}

const outDir = path.resolve(process.argv[2] ?? 'email-previews');
await mkdir(outDir, { recursive: true });

const written = [];
for (const preview of PREVIEWS) {
  const file = `${preview.name}.html`;
  await writeFile(path.join(outDir, file), await render(preview.element));
  console.log(path.join(outDir, file));
  written.push({ ...preview, file });
}

const index = path.join(outDir, 'index.html');
await writeFile(index, indexHtml(written));
console.log(`\nopen ${index}`);
