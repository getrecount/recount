import { Button, Column, Heading, Link, Row, Section, Text } from 'react-email';

import type { AlertItem } from '@/services/alertDigests';
import Layout from './Layout';
import * as s from './styles';

const { colors } = s;

type Item = AlertItem & { url: string };

type Props = {
  projectName: string;
  items: Item[];
  // All of them, listed or not.
  total: number;
  issuesUrl: string;
  logoUrl?: string;
};

const LEVEL = {
  error: { label: 'Error', color: colors.danger },
  warn: { label: 'Warning', color: colors.warning }
};

const REASON = {
  new: 'New',
  reopened: 'Back after being resolved',
  returned: 'Back after a quiet week'
};

const reasonText = ({ reason }: AlertItem) =>
  reason ? REASON[reason] : 'Still happening';

function affected({ kind, runs }: AlertItem): string {
  const noun = kind === 'ingest' ? 'trace' : 'run';
  return `${runs.toLocaleString('en')} ${noun}${runs === 1 ? '' : 's'}`;
}

// Under one heading per workflow and environment, in the order first listed.
function byWorkflow(items: Item[]): Item[][] {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = JSON.stringify([item.name, item.environment]);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()];
}

export function alertSubject({
  projectName,
  items,
  total
}: Pick<Props, 'projectName' | 'total'> & { items: AlertItem[] }): string {
  // A label can have line breaks, which mail providers refuse in a subject.
  return total === 1
    ? `${items[0].label.replace(/\s+/g, ' ').trim()} in ${projectName}`
    : `${total} issues in ${projectName}`;
}

function Level({ item }: { item: Item }) {
  const { label, color } = LEVEL[item.level];
  return <span style={{ color, fontWeight: '500' }}>{label}</span>;
}

function OneIssue({ item }: { item: Item }) {
  const facts: [string, React.ReactNode][] = [
    ['Workflow', item.name],
    ...(item.environment
      ? [['Environment', item.environment] as [string, string]]
      : []),
    ['Level', <Level key="level" item={item} />],
    ['Status', reasonText(item)],
    ['Affected', affected(item)]
  ];
  return (
    <Section style={{ margin: '24px 0 28px' }}>
      {facts.map(([name, value]) => (
        <Row key={name} style={rule}>
          <Column style={factName}>{name}</Column>
          <Column style={factValue}>{value}</Column>
        </Row>
      ))}
    </Section>
  );
}

function IssueList({ items }: { items: Item[] }) {
  return byWorkflow(items).map((group) => {
    const { name, environment, issueId } = group[0];
    return (
      <Section key={issueId} style={{ margin: '28px 0 0' }}>
        <Text style={groupTitle}>
          {name}
          {environment && <span style={groupDetail}>{` ${environment}`}</span>}
        </Text>
        {group.map((item) => (
          <Row key={item.issueId} style={rule}>
            <Column style={issueCell}>
              <Link href={item.url} style={issueLink}>
                {item.label}
              </Link>
              <Text style={issueDetail}>
                <Level item={item} />
                {` · ${reasonText(item)}`}
              </Text>
            </Column>
            <Column align="right" style={countCell}>
              {affected(item)}
            </Column>
          </Row>
        ))}
      </Section>
    );
  });
}

export default function AlertEmail({
  projectName,
  items,
  total,
  issuesUrl,
  logoUrl
}: Props) {
  const one = total === 1;
  const unlisted = total - items.length;
  return (
    <Layout
      preview={items.map((i) => i.label).join(', ')}
      logoUrl={logoUrl}
      footer={`You're on an alert rule for ${projectName}. A team owner or admin can change it in the project's settings.`}
    >
      <Text style={project}>{projectName}</Text>
      <Heading style={heading}>
        {one ? items[0].label : `${total} issues need a look`}
      </Heading>
      {one ? <OneIssue item={items[0]} /> : <IssueList items={items} />}
      {!one && (
        <Text style={more}>
          {unlisted > 0 && `And ${unlisted} more on the Issues page.`}
        </Text>
      )}
      <Button style={button} href={one ? items[0].url : issuesUrl}>
        {one ? 'Open issue' : 'Open issues'}
      </Button>
    </Layout>
  );
}

const project: React.CSSProperties = {
  fontSize: '13px',
  lineHeight: '20px',
  color: colors.textMuted,
  margin: '0 0 4px'
};

const heading: React.CSSProperties = {
  ...s.h1,
  fontSize: '24px',
  lineHeight: '32px',
  letterSpacing: '-0.02em',
  margin: 0
};

// On the row, so a hairline runs the card's full width.
const rule: React.CSSProperties = {
  borderTop: `1px solid ${colors.border}`
};

const factName: React.CSSProperties = {
  width: '120px',
  padding: '10px 0',
  fontSize: '13px',
  lineHeight: '20px',
  color: colors.textMuted,
  verticalAlign: 'top'
};

const factValue: React.CSSProperties = {
  ...factName,
  width: 'auto',
  color: colors.textPrimary
};

const groupTitle: React.CSSProperties = {
  fontSize: '13px',
  lineHeight: '20px',
  fontWeight: '600',
  color: colors.textPrimary,
  margin: '0 0 8px'
};

const groupDetail: React.CSSProperties = {
  fontWeight: '400',
  color: colors.textMuted
};

const issueCell: React.CSSProperties = {
  padding: '12px 16px 12px 0',
  verticalAlign: 'top'
};

const issueLink: React.CSSProperties = {
  fontSize: '14px',
  lineHeight: '20px',
  fontWeight: '500',
  color: colors.textPrimary,
  textDecoration: 'none'
};

const issueDetail: React.CSSProperties = {
  fontSize: '13px',
  lineHeight: '20px',
  color: colors.textMuted,
  margin: '2px 0 0'
};

const countCell: React.CSSProperties = {
  padding: '12px 0',
  fontSize: '13px',
  lineHeight: '20px',
  color: colors.textSecondary,
  verticalAlign: 'top',
  whiteSpace: 'nowrap'
};

const more: React.CSSProperties = {
  fontSize: '13px',
  lineHeight: '20px',
  color: colors.textMuted,
  margin: '12px 0 24px'
};

// Squared, as the dashboard's buttons are.
const button: React.CSSProperties = { ...s.button, borderRadius: '4px' };
