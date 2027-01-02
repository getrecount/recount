import { render } from '@react-email/render';

import type { DeliveryAudience, DeliveryPayload } from 'reports';

import ProjectInviteEmail, {
  projectInviteSubject
} from '@/emails/ProjectInviteEmail';
import InvitationEmail, { invitationSubject } from '@/emails/InvitationEmail';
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
import { portalHostnameForTeam } from '@/plugins';
import { portalUrl } from '@/utils/portalUrls';
import type { AlertPayload } from './alertDigests';
import { sendEmail } from './mailTransport';

const APP_URL = process.env.DASHBOARD_URL ?? 'http://localhost:5173';
// Required in production (requiredSettings.ts). Mailpit, used locally, takes
// any address.
const FROM_ADDRESS = process.env.MAIL_FROM_ADDRESS || 'noreply@localhost';
const FROM = `Recount <${FROM_ADDRESS}>`;
const LOGO_URL = `${APP_URL}/email-logo.png`;

export async function sendInvitationEmail({
  email,
  teamName,
  inviterName,
  role,
  token
}: {
  email: string;
  teamName: string;
  inviterName: string;
  role: string;
  token: string;
}): Promise<void> {
  const inviteUrl = `${APP_URL}/-/invite/${token}`;
  const html = await render(
    InvitationEmail({
      teamName,
      inviterName,
      role,
      inviteUrl,
      logoUrl: LOGO_URL
    })
  );

  await sendEmail({
    from: FROM,
    to: email,
    subject: invitationSubject(teamName),
    html
  });
}

// Throws if the provider refuses, since the caller needs to know. On a portal,
// sent in the team's and portal's name.
export async function sendSignInCodeEmail({
  email,
  code,
  portal
}: {
  email: string;
  code: string;
  portal?: { teamName: string; portalName: string | null } | null;
}): Promise<void> {
  const signingInTo = portal ? (portal.portalName ?? portal.teamName) : null;
  const html = await render(
    SignInCodeEmail({
      code,
      signingInTo,
      logoUrl: portal ? undefined : LOGO_URL
    })
  );

  const { error } = await sendEmail({
    from: portal ? fromTeam(portal.teamName) : FROM,
    to: email,
    subject: signInCodeSubject(code, signingInTo),
    html
  });
  if (error) {
    throw new Error(`Sign-in code email not sent: ${error.message}`);
  }
}

// Throws if the provider refuses, since the caller needs to know.
export async function sendEnvironmentPurgeCodeEmail({
  email,
  code,
  environment,
  projectName,
  teamName
}: {
  email: string;
  code: string;
  environment: string;
  projectName: string;
  teamName: string;
}): Promise<void> {
  const html = await render(
    EnvironmentPurgeCodeEmail({
      code,
      environment,
      projectName,
      teamName,
      logoUrl: LOGO_URL
    })
  );

  const { error } = await sendEmail({
    from: FROM,
    to: email,
    subject: environmentPurgeCodeSubject(code, environment),
    html
  });
  if (error) {
    throw new Error(`Purge code email not sent: ${error.message}`);
  }
}

export async function sendProjectInviteEmail({
  email,
  portalName,
  inviterName,
  inviteUrl
}: {
  email: string;
  portalName: string;
  inviterName: string;
  inviteUrl: string;
}): Promise<void> {
  const html = await render(
    ProjectInviteEmail({
      portalName,
      inviterName,
      accessUrl: inviteUrl,
      logoUrl: LOGO_URL
    })
  );

  await sendEmail({
    from: FROM,
    to: email,
    subject: projectInviteSubject(inviterName, portalName),
    html
  });
}

// Quoted, so a name with a comma isn't read as two addresses.
export function fromTeam(teamName: string): string {
  const name = `${teamName} via Recount`.replace(/["\\]/g, '\\$&');
  return `"${name}" <${FROM_ADDRESS}>`;
}

// The dashboard for team members, the portal for portal members (on the
// host a plugin gives, if any).
export function reportUrl(
  payload: DeliveryPayload,
  audience: DeliveryAudience,
  portalHostname: string | null = null
): string {
  const { teamSlug, projectSlug, portalSlug, portalProjectSlug, reportId } =
    payload;
  if (audience === 'portal' && portalSlug) {
    const portal = portalUrl(teamSlug, portalSlug, portalHostname);
    // Older queued emails name no project: fall back to the portal's home.
    return portalProjectSlug
      ? `${portal}/${portalProjectSlug}/reports/${reportId}`
      : portal;
  }
  return `${APP_URL}/${teamSlug}/${projectSlug}/reports/${reportId}`;
}

// Throws if the provider refuses, so it's retried. The delivery ID is the
// idempotency key, so a retry after a successful send isn't sent twice.
export async function sendReportDelivery(delivery: {
  id: string;
  email: string;
  audience: DeliveryAudience;
  payload: DeliveryPayload;
}): Promise<void> {
  const { payload, audience } = delivery;
  // Looked up at send time, so a host that went live since queueing is used.
  const portalHostname =
    audience === 'portal' && payload.portalSlug
      ? await portalHostnameForTeam(payload.teamSlug)
      : null;
  const url = reportUrl(payload, audience, portalHostname);
  const logoUrl = audience === 'team' ? LOGO_URL : undefined;
  const html = await render(
    payload.export
      ? ExportReadyEmail({
          audience,
          title: payload.title,
          subject: payload.subject,
          period: payload.period,
          teamName: payload.teamName,
          rows: payload.export.rows,
          traces: payload.export.traces,
          reportUrl: url,
          logoUrl
        })
      : ReportReadyEmail({
          audience,
          title: payload.title,
          subject: payload.subject,
          period: payload.period,
          teamName: payload.teamName,
          attentionCount: payload.attentionCount,
          attention: payload.attention,
          reportUrl: url,
          logoUrl
        })
  );
  const { error } = await sendEmail(
    {
      from: audience === 'portal' ? fromTeam(payload.teamName) : FROM,
      to: delivery.email,
      subject: payload.export
        ? exportReadySubject(payload)
        : reportReadySubject(payload),
      html
    },
    { idempotencyKey: `report-delivery/${delivery.id}` }
  );
  if (error) {
    throw new Error(`${error.name}: ${error.message}`);
  }
}

// Throws if the provider refuses, so it's retried without sending twice.
export async function sendAlertEmail({
  id,
  email,
  payload
}: {
  id: string;
  email: string;
  payload: AlertPayload;
}): Promise<void> {
  const issuesUrl = `${APP_URL}/${payload.teamSlug}/${payload.projectSlug}/issues`;
  const html = await render(
    AlertEmail({
      projectName: payload.projectName,
      items: payload.items.map((item) => ({
        ...item,
        url: `${issuesUrl}/${item.issueId}`
      })),
      total: payload.total,
      issuesUrl,
      logoUrl: LOGO_URL
    })
  );
  const { error } = await sendEmail(
    { from: FROM, to: email, subject: alertSubject(payload), html },
    { idempotencyKey: `alert-email/${id}` }
  );
  if (error) {
    throw new Error(`${error.name}: ${error.message}`);
  }
}
