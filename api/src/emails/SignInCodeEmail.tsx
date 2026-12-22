import { Heading, Text } from 'react-email';

import Layout from './Layout';
import * as s from './styles';

type Props = {
  code: string;
  // For portal sign-ins: sent in its name, without Recount's logo.
  signingInTo?: string | null;
  logoUrl?: string;
};

export function signInCodeSubject(
  code: string,
  signingInTo?: string | null
): string {
  return `${code} is your ${signingInTo ?? 'Recount'} sign-in code`;
}

export default function SignInCodeEmail({ code, signingInTo, logoUrl }: Props) {
  return (
    <Layout
      preview={`Your sign-in code is ${code}`}
      logoUrl={logoUrl}
      footer="This code expires in 10 minutes. If you didn't ask for it, you can safely ignore this email."
    >
      <Heading style={s.h1}>Your sign-in code</Heading>
      <Text style={s.paragraph}>
        {`Enter this code where you asked to sign in to ${signingInTo ?? 'Recount'}.`}
      </Text>
      <Text style={s.code}>{code}</Text>
    </Layout>
  );
}
