import { Heading, Text, Button } from 'react-email';

import Layout from './Layout';
import * as s from './styles';

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  developer: 'Developer',
  member: 'Member'
};

type Props = {
  teamName: string;
  inviterName: string;
  role: string;
  inviteUrl: string;
  logoUrl: string;
};

export function invitationSubject(teamName: string): string {
  return `You've been invited to join ${teamName}`;
}

export default function InvitationEmail({
  teamName,
  inviterName,
  role,
  inviteUrl,
  logoUrl
}: Props) {
  const roleLabel = ROLE_LABELS[role] ?? role;

  return (
    <Layout
      preview={`${inviterName} invited you to join ${teamName}`}
      logoUrl={logoUrl}
      footer="This invitation expires in 7 days. If you didn't expect it, you can safely ignore this email."
    >
      <Heading style={s.h1}>Join {teamName} on Recount</Heading>
      <Text style={s.paragraph}>
        <strong style={s.strong}>{inviterName}</strong> has invited you to join
        the <strong style={s.strong}>{teamName}</strong> team as{' '}
        {/^[aeiou]/i.test(roleLabel) ? 'an' : 'a'}{' '}
        <strong style={s.strong}>{roleLabel}</strong>.
      </Text>
      <Button style={s.button} href={inviteUrl}>
        Accept invitation
      </Button>
    </Layout>
  );
}
