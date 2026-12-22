import { Heading, Text, Button } from 'react-email';

import Layout from './Layout';
import * as s from './styles';

type Props = {
  portalName: string;
  inviterName: string;
  accessUrl: string;
  logoUrl: string;
};

export function projectInviteSubject(
  inviterName: string,
  portalName: string
): string {
  return `${inviterName} invited you to ${portalName}`;
}

export default function ProjectInviteEmail({
  portalName,
  inviterName,
  accessUrl,
  logoUrl
}: Props) {
  return (
    <Layout
      preview={`${inviterName} invited you to ${portalName}`}
      logoUrl={logoUrl}
      footer="If you didn't expect this invitation, you can safely ignore this email."
    >
      <Heading style={s.h1}>Join {portalName} on Recount</Heading>
      <Text style={s.paragraph}>
        <strong style={s.strong}>{inviterName}</strong> has invited you to the{' '}
        <strong style={s.strong}>{portalName}</strong> portal. Sign in or create
        a free account to get access.
      </Text>
      <Button style={s.button} href={accessUrl}>
        Accept invitation
      </Button>
    </Layout>
  );
}
