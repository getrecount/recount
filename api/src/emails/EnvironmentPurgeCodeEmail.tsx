import { Heading, Text } from 'react-email';

import Layout from './Layout';
import * as s from './styles';

type Props = {
  code: string;
  environment: string;
  projectName: string;
  teamName: string;
  logoUrl?: string;
};

export function environmentPurgeCodeSubject(
  code: string,
  environment: string
): string {
  return `${code} is your code to purge ${environment}`;
}

// Says plainly what the code does, so it can't be mistaken for a sign-in code
// and handed over.
export default function EnvironmentPurgeCodeEmail({
  code,
  environment,
  projectName,
  teamName,
  logoUrl
}: Props) {
  return (
    <Layout
      preview={`Your code to purge ${environment} is ${code}`}
      logoUrl={logoUrl}
      footer="This code expires in 10 minutes. If you didn't ask for it, don't share it with anyone, and tell your team's owner: someone may have access to your account."
    >
      <Heading style={s.h1}>Confirm the purge</Heading>
      <Text style={s.paragraph}>
        {`Enter this code in Recount to permanently delete every trace in the ${environment} environment of ${projectName} (${teamName}), with its records and summaries. This can't be undone.`}
      </Text>
      <Text style={s.code}>{code}</Text>
    </Layout>
  );
}
