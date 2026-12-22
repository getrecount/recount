import {
  Html,
  Head,
  Preview,
  Body,
  Container,
  Section,
  Text,
  Img,
  Link
} from 'react-email';

import { getOperator } from '@/plugins';
import * as s from './styles';

type Props = {
  preview: string;
  // Omitted from client emails, which carry the team's name instead.
  logoUrl?: string;
  footer: React.ReactNode;
  children: React.ReactNode;
};

export default function Layout({ preview, logoUrl, footer, children }: Props) {
  const operator = logoUrl ? getOperator() : null;
  return (
    <Html lang="en">
      <Head>
        {/* Light only: asks clients with a dark mode not to recolour it.
            Apple Mail and iOS Mail honour this; Gmail and Outlook's apps may
            still invert it. */}
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light only" />
        <style>{':root { color-scheme: light only; }'}</style>
      </Head>
      <Preview>{preview}</Preview>
      <Body style={s.body}>
        <Container style={s.container}>
          {logoUrl && (
            <Section style={s.logoSection}>
              <Img src={logoUrl} alt="Recount" width={77} height={24} />
            </Section>
          )}
          <Section style={s.card}>{children}</Section>
          <Text style={s.footer}>{footer}</Text>
          {operator && (
            <Text style={s.company}>
              {`Sent from ${operator.name}`}
              <br />
              <Link
                href={`mailto:${operator.supportEmail}`}
                style={s.companyLink}
              >
                {operator.supportEmail}
              </Link>
            </Text>
          )}
        </Container>
      </Body>
    </Html>
  );
}
