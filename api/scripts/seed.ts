// Seeds an existing local project with realistic traces over the last few
// days: a credit decisioning platform for three lenders, covering every span
// type, nested groups, alerts, redaction and public spans.
//
//   pnpm --filter api seed                          # the only project, or lists them
//   pnpm --filter api seed --project <id|slug|name>
//   pnpm --filter api seed --days 14 --scale 2
//   pnpm --filter api seed --dry-run                # validate only, write nothing
//   pnpm --filter api seed --records                # also the record sets
//   pnpm --filter api seed --portal                 # also a branded portal
//
// Payloads are validated like POST /ingest and written straight to the
// database, without touching usage. Afterwards, run `pnpm --filter db summarise`
// to roll the new days up.
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { and, desc, eq, gt, or } from 'drizzle-orm';
import sharp from 'sharp';
import {
  getTeamEntitlements,
  markPortalChange,
  portalProjects,
  portals,
  projects,
  recordSets,
  teams
} from 'db';

import db, { pool } from '@/services/database';
import { parseIngestBody } from '@/controllers/ingest';
import { createIngestFunctions } from '@/services/ingest';
import { createRecordSet, indexSyncsSettled } from '@/services/recordSets';
import { uploadBrandingAsset } from '@/services/s3';

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    days: { type: 'string', default: '7' },
    scale: { type: 'string', default: '1' },
    'dry-run': { type: 'boolean', default: false },
    records: { type: 'boolean', default: false },
    portal: { type: 'boolean', default: false }
  }
});

const days = Number(values.days);
const scale = Number(values.scale);
if (!Number.isInteger(days) || days < 1) {
  throw new Error('--days must be a positive whole number');
}
if (!(scale > 0)) {
  throw new Error('--scale must be a positive number');
}

// --- random helpers ---

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const int = (min: number, max: number) => Math.floor(rand(min, max + 1));
const chance = (p: number) => Math.random() < p;
const pick = <T>(items: readonly T[]): T =>
  items[Math.floor(Math.random() * items.length)];
const money = (n: number) => Math.round(n * 100) / 100;

// --- trace builder ---

type SpanInput = Record<string, unknown> & {
  type: string;
  durationMs?: number;
};

type RawSpan = SpanInput & { order: number; parentOrder?: number };

class Trace {
  private spans: RawSpan[] = [];

  constructor(
    private name: string,
    private metadata: Record<string, string | number | boolean | null> = {},
    private environment = 'Production'
  ) {}

  add(span: SpanInput, parent?: number): number {
    const order = this.spans.length;
    this.spans.push({
      ...span,
      order,
      ...(parent !== undefined && { parentOrder: parent })
    });
    return order;
  }

  group(name: string, parent: number | undefined, fill: (g: number) => void) {
    const g = this.add({ type: 'group', name }, parent);
    fill(g);
    return g;
  }

  message(text: string, level: 'info' | 'warn' | 'error', parent?: number) {
    return this.add(
      { type: 'message', name: messageName(level), text, level },
      parent
    );
  }

  // Groups take the summed duration of their children; the trace takes its
  // top-level spans' plus a little overhead.
  build() {
    const durationOf = (order: number): number => {
      const span = this.spans[order];
      if (span.type !== 'group') {
        return span.durationMs ?? 0;
      }
      const total = this.spans
        .filter((s) => s.parentOrder === order)
        .reduce((sum, s) => sum + durationOf(s.order), 0);
      span.durationMs = total;
      return total;
    };
    const topLevel = this.spans
      .filter((s) => s.parentOrder === undefined)
      .reduce((sum, s) => sum + durationOf(s.order), 0);
    return {
      name: this.name,
      environment: this.environment,
      metadata: this.metadata,
      durationMs: topLevel + int(2, 40),
      retentionPeriod: '30d',
      spans: this.spans
    };
  }
}

function messageName(level: 'info' | 'warn' | 'error') {
  return level === 'error'
    ? 'Error'
    : level === 'warn'
      ? 'Warning'
      : 'Info message';
}

// --- shared fixtures ---

// Every trace carries its lender, so a portal can filter on it.
const LENDERS = [
  { id: 'tidewell-mutual', name: 'Tidewell Mutual', weight: 0.5 },
  { id: 'corella-cu', name: 'Corella Credit Union', weight: 0.3 },
  { id: 'northgate-finance', name: 'Northgate Finance', weight: 0.2 }
] as const;
type Lender = (typeof LENDERS)[number];

const PRODUCTS = [
  {
    name: 'Personal loan',
    rate: 9.49,
    min: 5000,
    max: 50000,
    terms: [24, 36, 60]
  },
  {
    name: 'Car loan',
    rate: 7.29,
    min: 10000,
    max: 80000,
    terms: [36, 48, 60, 84]
  },
  {
    name: 'Debt consolidation',
    rate: 10.99,
    min: 8000,
    max: 60000,
    terms: [36, 60]
  },
  { name: 'Credit card', rate: 13.99, min: 2000, max: 15000, terms: [0] }
] as const;

const PURPOSES: Record<string, string[]> = {
  'Personal loan': ['Home renovation', 'Wedding', 'Medical expenses', 'Travel'],
  'Car loan': [
    'New vehicle',
    'Used vehicle (dealer)',
    'Used vehicle (private)'
  ],
  'Debt consolidation': [
    'Consolidate credit cards',
    'Consolidate personal loans'
  ],
  'Credit card': ['Everyday spending', 'Balance transfer']
};

// Monthly HEM benchmarks; the highest of declared, observed or HEM is used.
const HOUSEHOLDS = [
  { type: 'Single', hem: 1850 },
  { type: 'Single, 1 dependant', hem: 2620 },
  { type: 'Couple', hem: 2750 },
  { type: 'Couple, 2 dependants', hem: 3910 }
] as const;

const EMPLOYERS = [
  'Coastline Health',
  'Meridian Logistics',
  'Brightwater Council',
  'Southbank Engineering',
  'Kinsman Retail Group',
  'Self-employed (ABN)'
];

const BROKERS = ['Finch Finance Brokers', 'Arbor Lending Partners', null, null];

// Policy before and after the update partway through the seeded days.
const POLICIES = {
  'v4.2': { minSurplus: 250, gamblingShare: 0.15, maxDti: 6, minScore: 580 },
  'v4.3': { minSurplus: 300, gamblingShare: 0.1, maxDti: 6, minScore: 600 }
} as const;

const POLICY_UPDATE_AT = (() => {
  const at = new Date();
  at.setDate(at.getDate() - Math.min(3, days - 1));
  at.setHours(9, 30, 0, 0);
  return at;
})();

const policyAt = (at: Date) => (at < POLICY_UPDATE_AT ? 'v4.2' : 'v4.3');

const SONNET = 'claude-sonnet-5-5';
const HAIKU = 'claude-haiku-5-5';

function pickLender(): Lender {
  let r = Math.random();
  for (const lender of LENDERS) {
    r -= lender.weight;
    if (r <= 0) {
      return lender;
    }
  }
  return LENDERS[0];
}

// Metadata reads as it's shown: "Decision: Approved", not "decision: approved".
const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);

const ref = (prefix: string) => `${prefix}-${int(100000, 999999)}`;

const aud = (n: number, cents = false) =>
  `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-AU', {
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0
  })}`;

const isoDate = (at: Date) => at.toISOString().slice(0, 10);

function addDays(at: Date, n: number) {
  const next = new Date(at);
  next.setDate(next.getDate() + n);
  return next;
}

// Amortising loan repayment; a card is assessed at 3.8% of its limit a month.
function monthlyRepayment(amount: number, ratePct: number, months: number) {
  if (months === 0) {
    return money(amount * 0.038);
  }
  const r = ratePct / 100 / 12;
  return money((amount * r) / (1 - (1 + r) ** -months));
}

function llmUsage(
  minIn: number,
  maxIn: number,
  minOut: number,
  maxOut: number
) {
  return {
    inputTokens: int(minIn, maxIn),
    outputTokens: int(minOut, maxOut)
  };
}

// --- scenarios ---

// One credit application, start to finish. Most of it is public.
function creditAssessment(at: Date): Trace {
  const lender = pickLender();
  const policyVersion = policyAt(at);
  const policy = POLICIES[policyVersion];
  const product = pick(PRODUCTS);
  const applicationId = ref('APP');
  const amount = Math.round(rand(product.min, product.max) / 500) * 500;
  const term = pick(product.terms);
  const channel = pick(['Online', 'Online', 'Broker', 'Branch']);
  const broker = channel === 'Broker' ? pick(BROKERS.filter(Boolean)) : null;
  const household = pick(HOUSEHOLDS);

  // A few applicants fall short in one way, so every rule fails somewhere.
  const weakness = pick([
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    'score',
    'serviceability',
    'gambling',
    'pep',
    'income',
    'defaults'
  ] as const);
  const score =
    weakness === 'score' ? int(420, policy.minScore - 10) : int(640, 890);
  const defaults = weakness === 'defaults' ? int(1, 2) : 0;
  const enquiries = weakness === 'score' ? int(5, 9) : int(0, 3);
  // Costs first, then an income that leaves the intended surplus.
  const housing = Math.round(rand(1400, 2900));
  const spending = {
    Groceries: Math.round(rand(450, 1100)),
    Transport: Math.round(rand(180, 520)),
    Utilities: Math.round(rand(160, 380)),
    Insurance: Math.round(rand(90, 320)),
    Entertainment: Math.round(rand(120, 600))
  };
  const spendingTotal = Object.values(spending).reduce((a, b) => a + b, 0);
  const existingDebt =
    weakness === 'serviceability' ? int(28000, 60000) : int(0, 24000);
  const existingCommitments = Math.round(existingDebt * 0.03);
  const assessmentRate = money(product.rate + 3);
  const repayment = monthlyRepayment(amount, assessmentRate, term);
  const actualRepayment = monthlyRepayment(amount, product.rate, term);
  const gamblingShare =
    weakness === 'gambling'
      ? rand(policy.gamblingShare + 0.02, 0.22)
      : chance(0.3)
        ? rand(0.002, 0.015)
        : 0;
  const margin =
    weakness === 'serviceability'
      ? -rand(50, 600)
      : rand(policy.minSurplus + 250, 2800);
  const netMonthly = Math.round(
    (Math.max(spendingTotal, household.hem) +
      housing +
      existingCommitments +
      repayment +
      margin) /
      (1 - gamblingShare)
  );
  const grossAnnual = Math.round((netMonthly * 12) / 0.74 / 100) * 100;
  const expenses = {
    ...spending,
    Gambling: Math.round(netMonthly * gamblingShare)
  };
  const observedExpenses = spendingTotal + expenses.Gambling;
  const declaredExpenses = Math.round(observedExpenses * rand(0.78, 0.95));
  const livingExpenses = Math.max(observedExpenses, household.hem);

  const declaredIncome =
    weakness === 'income'
      ? Math.round(netMonthly * rand(1.18, 1.35))
      : netMonthly;
  const bankIncome = Math.round(netMonthly * rand(0.99, 1.02));
  const verifiedIncome = Math.min(declaredIncome, bankIncome);
  const surplus = Math.round(
    verifiedIncome - livingExpenses - housing - existingCommitments - repayment
  );
  const dti = money((existingDebt + amount) / grossAnnual);
  const pepMatch = weakness === 'pep';
  const incomeGap = declaredIncome / bankIncome - 1;

  type Result = 'Pass' | 'Fail' | 'Refer';
  // Each rule's figure as a number too, for the alert's checks.
  const rules: [string, string, string, string, Result, number][] = [
    ['ID-01', 'Identity verified', 'Full match', 'Full match', 'Pass', 1],
    [
      'AML-02',
      'Sanctions and PEP screen',
      'No match',
      pepMatch ? 'Potential PEP match' : 'No match',
      pepMatch ? 'Refer' : 'Pass',
      pepMatch ? 1 : 0
    ],
    [
      'CR-01',
      'Credit score',
      `${policy.minScore} or more`,
      String(score),
      score >= policy.minScore ? 'Pass' : 'Fail',
      score
    ],
    [
      'CR-04',
      'Defaults in last 5 years',
      'None',
      String(defaults),
      defaults === 0 ? 'Pass' : 'Fail',
      defaults
    ],
    [
      'IN-02',
      'Declared vs verified income',
      'Within 10%',
      `${incomeGap >= 0 ? '+' : ''}${Math.round(incomeGap * 100)}%`,
      incomeGap <= 0.1 ? 'Pass' : 'Refer',
      Math.round(incomeGap * 100)
    ],
    [
      'SV-01',
      'Monthly surplus at assessment rate',
      `${aud(policy.minSurplus)} or more`,
      aud(surplus),
      surplus >= policy.minSurplus ? 'Pass' : 'Fail',
      surplus
    ],
    [
      'SV-03',
      'Debt to income',
      `${policy.maxDti}x or less`,
      `${dti.toFixed(1)}x`,
      dti <= policy.maxDti ? 'Pass' : 'Fail',
      dti
    ],
    [
      'VC-01',
      'Gambling spend share of income',
      `Under ${Math.round(policy.gamblingShare * 100)}%`,
      `${(gamblingShare * 100).toFixed(1)}%`,
      gamblingShare < policy.gamblingShare ? 'Pass' : 'Refer',
      money(gamblingShare * 100)
    ]
  ];
  const failed = rules.filter((r) => r[4] === 'Fail');
  const referred = rules.filter((r) => r[4] === 'Refer');
  const decision = failed.length
    ? 'declined'
    : referred.length
      ? 'referred'
      : 'approved';
  const firstReason = (failed[0] ?? referred[0])?.[1] ?? null;
  // Risk-based pricing: the better the score, the closer to the base rate.
  const offeredRate = money(product.rate + Math.max(0, (760 - score) / 60));

  const t = new Trace(
    'Credit assessment',
    {
      Lender: lender.name,
      'Application ID': applicationId,
      Product: product.name,
      Amount: amount,
      Channel: channel,
      'Credit score': score,
      Surplus: surplus,
      Decision: sentence(decision),
      Reason: firstReason,
      Policy: policyVersion
    },
    chance(0.05) ? 'Staging' : 'Production'
  );

  t.add({
    type: 'json',
    name: 'Application',
    public: true,
    input: {
      applicationId,
      lender: lender.name,
      product: product.name,
      amount,
      termMonths: term || null,
      purpose: pick(PURPOSES[product.name]),
      channel,
      broker,
      household: household.type,
      applicant: {
        name: { __redacted: true },
        dateOfBirth: { __redacted: true },
        email: { __redacted: true },
        residency: 'Australian citizen',
        employment: pick(EMPLOYERS),
        declaredNetMonthlyIncome: declaredIncome,
        declaredMonthlyExpenses: declaredExpenses
      }
    }
  });

  t.group('Identity and AML', undefined, (g) => {
    t.add(
      {
        type: 'http',
        name: 'Verify identity',
        description: "Driver licence checked against the issuer's records",
        durationMs: int(400, 1600),
        public: true,
        input: {
          method: 'POST',
          url: 'https://api.idverify.example.com/v2/documents/verify',
          headers: { authorization: { __redacted: true } },
          content_type: 'json',
          body: {
            documentType: 'driver_licence',
            number: { __redacted: true },
            dateOfBirth: { __redacted: true },
            familyName: { __redacted: true }
          }
        },
        output: {
          status: 200,
          content_type: 'json',
          body: {
            verified: true,
            matchLevel: 'full',
            checkedAt: at.toISOString()
          }
        }
      },
      g
    );
    t.add(
      {
        type: 'http',
        name: 'Sanctions and PEP screen',
        durationMs: int(250, 900),
        public: true,
        input: {
          method: 'POST',
          url: 'https://api.screening.example.com/v1/screen',
          headers: { authorization: { __redacted: true } },
          content_type: 'json',
          body: {
            name: { __redacted: true },
            dateOfBirth: { __redacted: true },
            lists: ['DFAT consolidated', 'UN', 'PEP']
          }
        },
        output: {
          status: 200,
          content_type: 'json',
          body: pepMatch
            ? {
                matches: [
                  {
                    list: 'PEP',
                    score: money(rand(0.82, 0.93)),
                    role: 'Local government councillor (former)'
                  }
                ]
              }
            : { matches: [] }
        },
        ...(pepMatch && {
          alerts: [
            {
              label: 'Potential PEP match - enhanced due diligence',
              level: 'warn'
            }
          ]
        })
      },
      g
    );
  });

  t.group('Credit history', undefined, (g) => {
    t.add(
      {
        type: 'http',
        name: 'Credit bureau enquiry',
        durationMs: int(600, 2400),
        input: {
          method: 'POST',
          url: 'https://api.bureau.example.com/v3/consumer-enquiries',
          headers: { authorization: { __redacted: true } },
          content_type: 'json',
          body: {
            enquiryType: 'credit_application',
            amount,
            subject: { __redacted: true }
          }
        },
        output: {
          status: 200,
          content_type: 'json',
          body: { score, defaults, enquiriesLast6Months: enquiries }
        }
      },
      g
    );
    const accounts = [
      ['Credit card', 'Major bank', aud(int(3, 15) * 1000), aud(int(0, 4000))],
      [
        'Car loan',
        'Finance company',
        aud(int(15, 40) * 1000),
        aud(int(2, 25) * 1000)
      ],
      ['Buy now pay later', 'BNPL provider', aud(2000), aud(int(0, 900))]
    ].slice(0, int(1, 3));
    t.add(
      {
        type: 'table',
        name: 'Credit file',
        public: true,
        output: {
          columns: [
            'Account',
            'Provider',
            'Limit',
            'Balance',
            'Last 24 months'
          ],
          rows: accounts.map((a) => [
            ...a,
            defaults && a === accounts[0]
              ? '2 missed, 1 default'
              : 'All on time'
          ]),
          rowHighlights: accounts.map((a) =>
            defaults && a === accounts[0] ? 'danger' : null
          ),
          summary: [
            {
              text: `Score ${score}`,
              highlight: score >= policy.minScore ? 'success' : 'danger'
            },
            { text: `${enquiries} enquiries in 6 months` },
            ...(defaults
              ? [
                  {
                    text: `${defaults} default${defaults > 1 ? 's' : ''}`,
                    highlight: 'danger' as const
                  }
                ]
              : [])
          ]
        }
      },
      g
    );
  });

  t.group('Income and expenses', undefined, (g) => {
    t.add(
      {
        type: 'llm',
        name: 'Read payslips',
        description:
          'Turns the two most recent payslips into structured fields',
        durationMs: int(1800, 4200),
        input: {
          provider: 'anthropic',
          model: HAIKU,
          system:
            'Extract employer, pay frequency, gross and net pay, and year-to-date figures from these payslips. Reply with JSON only.',
          messages: [
            {
              role: 'user',
              content: '[payslip-1.pdf, 1 page] [payslip-2.pdf, 1 page]'
            }
          ]
        },
        output: {
          response: {
            employer: pick(EMPLOYERS),
            payFrequency: 'fortnightly',
            grossPerPeriod: Math.round(grossAnnual / 26),
            netPerPeriod: Math.round((netMonthly * 12) / 26),
            grossYearToDate: Math.round((grossAnnual / 26) * int(6, 9)),
            confidence: money(rand(0.93, 0.99))
          },
          ...llmUsage(2400, 3800, 90, 160),
          stopReason: 'end_turn'
        }
      },
      g
    );
    t.add(
      {
        type: 'http',
        name: 'Open banking data',
        description:
          '90 days of transactions, shared by the applicant under the CDR',
        durationMs: int(1200, 5200),
        input: {
          method: 'GET',
          url: 'https://api.cdr.example.com/banking/accounts/transactions?oldest-time=-P90D',
          headers: {
            authorization: { __redacted: true },
            'x-v': '1'
          }
        },
        output: {
          status: 200,
          content_type: 'json',
          body: { accounts: int(1, 3), transactions: int(180, 640) }
        }
      },
      g
    );
    t.add(
      {
        type: 'table',
        name: 'Income verification',
        public: true,
        output: {
          columns: ['Source', 'Monthly (net)'],
          rows: [
            ['Declared on application', aud(declaredIncome)],
            ['Payslips', aud(netMonthly)],
            ['Salary deposits (bank data)', aud(bankIncome)],
            ['Used for assessment', aud(verifiedIncome)]
          ],
          rowHighlights: [incomeGap > 0.1 ? 'warn' : null, null, null, 'info'],
          summary: [
            {
              text:
                incomeGap > 0.1
                  ? `Declared ${Math.round(incomeGap * 100)}% above verified`
                  : 'Declared income verified',
              highlight: incomeGap > 0.1 ? 'warn' : 'success'
            }
          ]
        },
        ...(incomeGap > 0.1 && {
          alerts: [
            {
              label: 'Declared income higher than verified',
              level: 'warn',
              checks: [
                { target: 'Declared', value: declaredIncome },
                { target: 'Verified', value: bankIncome }
              ]
            }
          ]
        })
      },
      g
    );
    t.add(
      {
        type: 'table',
        name: 'Living expenses',
        public: true,
        output: {
          columns: ['Category', 'From bank data'],
          rows: [
            ...Object.entries(expenses).map(([category, n]) => [
              category,
              aud(n)
            ]),
            ['Declared on application', aud(declaredExpenses)],
            [
              `HEM benchmark (${household.type.toLowerCase()})`,
              aud(household.hem)
            ],
            ['Used for assessment (highest)', aud(livingExpenses)]
          ],
          rowHighlights: [
            ...Object.keys(expenses).map((category) =>
              category === 'Gambling' && gamblingShare >= policy.gamblingShare
                ? ('warn' as const)
                : null
            ),
            null,
            null,
            'info'
          ]
        }
      },
      g
    );
    const months = [-2, -1, 0].map((n) =>
      addDays(at, n * 30).toLocaleString('en-AU', { month: 'short' })
    );
    t.add(
      {
        type: 'chart',
        name: 'Cash flow, last 90 days',
        public: true,
        output: {
          type: 'bar',
          labels: months,
          series: [
            {
              name: 'Income',
              data: months.map(() => Math.round(bankIncome * rand(0.96, 1.04)))
            },
            {
              name: 'Spending',
              data: months.map(() =>
                Math.round(
                  (observedExpenses + housing) * rand(0.9, 1.1) +
                    existingCommitments
                )
              )
            }
          ]
        }
      },
      g
    );
  });

  t.add({
    type: 'table',
    name: 'Serviceability',
    description: `New repayment assessed at ${assessmentRate}%: the ${product.rate}% product rate plus a 3% buffer`,
    public: true,
    output: {
      columns: ['', 'Monthly'],
      rows: [
        ['Verified net income', aud(verifiedIncome)],
        ['Living expenses', aud(-livingExpenses)],
        ['Housing', aud(-housing)],
        ['Existing commitments', aud(-existingCommitments)],
        [`New repayment at ${assessmentRate}%`, aud(-repayment)],
        ['Surplus', aud(surplus)]
      ],
      rowHighlights: [
        null,
        null,
        null,
        null,
        null,
        surplus >= policy.minSurplus ? 'success' : 'danger'
      ],
      summary: [
        {
          text: `Needs ${aud(policy.minSurplus)} or more (policy ${policyVersion})`
        },
        {
          text: `Debt to income ${dti.toFixed(1)}x`,
          highlight: dti <= policy.maxDti ? 'success' : 'danger'
        }
      ]
    }
  });

  t.add({
    type: 'llm',
    name: 'Vulnerability screen',
    description:
      "Looks for signs of hardship or vulnerability the lender's policy says to act on",
    durationMs: int(1500, 3800),
    input: {
      provider: 'anthropic',
      model: SONNET,
      system:
        'You review credit applications for indicators of financial hardship or vulnerability under the lender\'s vulnerable customer policy. Consider transaction categories, notes and the application. Reply with JSON: {"indicators": string[], "recommendation": "proceed" | "refer", "rationale": string}.',
      messages: [
        {
          role: 'user',
          content: JSON.stringify({
            product: product.name,
            amount,
            monthlyGambling: expenses.Gambling,
            gamblingShareOfIncome: money(gamblingShare),
            dishonoursLast90Days:
              gamblingShare >= policy.gamblingShare ? int(1, 3) : 0,
            notes:
              channel === 'Branch'
                ? 'Applicant attended branch in person.'
                : null
          })
        }
      ]
    },
    output: {
      response:
        gamblingShare >= policy.gamblingShare
          ? {
              indicators: [
                `Gambling is ${(gamblingShare * 100).toFixed(0)}% of net income`,
                'Recent dishonoured direct debits'
              ],
              recommendation: 'refer',
              rationale:
                'Spending patterns suggest possible financial stress. A credit officer should speak with the applicant before any offer is made.'
            }
          : {
              indicators: [],
              recommendation: 'proceed',
              rationale:
                'No indicators of hardship or vulnerability in the application or transaction data.'
            },
      ...llmUsage(900, 1500, 60, 140),
      stopReason: 'end_turn'
    },
    ...(gamblingShare >= policy.gamblingShare && {
      alerts: [
        {
          label: 'Possible vulnerability - refer to credit officer',
          level: 'warn',
          checks: [{ target: 'Gambling share', value: money(gamblingShare) }]
        }
      ]
    })
  });

  t.add({
    type: 'table',
    name: 'Credit policy',
    description: `Every rule in policy ${policyVersion}, with this applicant's figures`,
    public: true,
    output: {
      columns: ['Rule', 'Check', 'Policy', 'Applicant', 'Result'],
      rows: rules.map((r) => r.slice(0, 5)),
      rowHighlights: rules.map((r) =>
        r[4] === 'Fail' ? 'danger' : r[4] === 'Refer' ? 'warn' : null
      ),
      summary: [
        { text: `Policy ${policyVersion}` },
        {
          text: `${rules.length - failed.length - referred.length} of ${rules.length} passed`,
          highlight:
            decision === 'approved'
              ? 'success'
              : decision === 'declined'
                ? 'danger'
                : 'warn'
        }
      ]
    },
    ...(decision !== 'approved' && {
      alerts: [
        {
          label:
            decision === 'declined'
              ? 'Declined by policy'
              : 'Referred by policy',
          level: decision === 'declined' ? 'error' : 'warn',
          checks: [...failed, ...referred].map((r) => ({
            target: `${r[0]} ${r[1]}`,
            value: r[5]
          }))
        }
      ]
    })
  });

  t.add({
    type: 'message',
    name: 'Decision',
    public: true,
    level: decision === 'approved' ? 'info' : 'warn',
    text:
      decision === 'approved'
        ? `Approved: ${aud(amount)} ${term ? `over ${term} months ` : 'limit '}at ${offeredRate.toFixed(2)}% p.a. Repayments ${aud(actualRepayment, true)} a month.`
        : decision === 'declined'
          ? `Declined: ${failed.map((r) => `${r[1].toLowerCase()} (${r[0]})`).join(', ')}. Reasons sent to the applicant with AFCA details.`
          : `Referred to a credit officer: ${referred.map((r) => `${r[1].toLowerCase()} (${r[0]})`).join(', ')}.`
  });

  if (decision !== 'referred') {
    t.add({
      type: 'http',
      name: 'Send decision notice',
      durationMs: int(120, 700),
      public: true,
      input: {
        method: 'POST',
        url: 'https://api.resend.com/emails',
        headers: { authorization: { __redacted: true } },
        content_type: 'json',
        body: {
          to: { __redacted: true },
          template: `decision-${decision}`,
          applicationId,
          attachments:
            decision === 'approved'
              ? ['credit-guide.pdf', 'key-facts-sheet.pdf', 'contract.pdf']
              : ['credit-guide.pdf', 'decline-reasons.pdf']
        }
      },
      output: {
        status: 200,
        content_type: 'json',
        body: { id: randomUUID() }
      }
    });
  }
  return t;
}

const HARDSHIP_REASONS = [
  'Reduced working hours',
  'Illness or injury',
  'Relationship breakdown',
  'Natural disaster',
  'Job loss'
];

// A hardship request: 21 days to respond, collections paused meanwhile.
function hardshipRequest(at: Date): Trace {
  const lender = pickLender();
  const requestId = ref('HR');
  const accountId = ref('LN');
  const reason = pick(HARDSHIP_REASONS);
  const balance = int(4, 45) * 1000;
  const repayment = Math.round(balance * rand(0.025, 0.04));
  const daysOpen = int(0, 20);
  const received = addDays(at, -daysOpen);
  const outcome = pick([
    'arrangement',
    'arrangement',
    'arrangement',
    'more information',
    'declined'
  ] as const);

  const t = new Trace('Hardship request', {
    Lender: lender.name,
    'Request ID': requestId,
    'Account ID': accountId,
    Reason: reason,
    'Days open': daysOpen,
    Outcome: sentence(outcome)
  });

  t.add({
    type: 'json',
    name: 'Request',
    public: true,
    input: {
      requestId,
      accountId,
      received: isoDate(received),
      channel: pick(['phone', 'online form', 'financial counsellor']),
      reason,
      customerSays: pick([
        'My hours were cut from five days to three and I can’t keep up with the full repayment.',
        'I’ve been off work for six weeks after surgery and my leave has run out.',
        'Since separating I’m paying the rent on my own and need some breathing room.'
      ])
    }
  });

  t.add({
    type: 'llm',
    name: 'Classify request',
    durationMs: int(800, 2200),
    input: {
      provider: 'anthropic',
      model: HAIKU,
      system:
        'Classify this hardship request: reason, whether the customer may be vulnerable, and the information still needed. Reply with JSON.',
      prompt: reason
    },
    output: {
      response: {
        reason,
        vulnerable:
          reason === 'Illness or injury' || reason === 'Natural disaster',
        stillNeeded:
          outcome === 'more information' ? ['Statement of income'] : []
      },
      ...llmUsage(300, 600, 40, 90),
      stopReason: 'end_turn'
    }
  });

  t.add({
    type: 'db',
    name: 'Load loan account',
    durationMs: int(3, 25),
    metadata: { table: 'loan_accounts', queryType: 'sql' },
    input: {
      query:
        'SELECT balance, repayment, arrears_days, collections_hold FROM loan_accounts WHERE id = $1',
      params: [accountId]
    },
    output: {
      balance,
      repayment,
      arrearsDays: int(0, 30),
      collectionsHold: true
    }
  });

  const options = [
    [
      'Pause repayments 3 months',
      aud(0),
      '+3 months',
      aud(Math.round(balance * 0.02))
    ],
    [
      'Reduced repayments 6 months',
      aud(Math.round(repayment / 2)),
      '+3 months',
      aud(Math.round(balance * 0.015))
    ],
    [
      'Extend loan term',
      aud(Math.round(repayment * 0.7)),
      '+12 months',
      aud(Math.round(balance * 0.05))
    ]
  ];
  t.add({
    type: 'table',
    name: 'Options assessed',
    public: true,
    output: {
      columns: ['Option', 'Monthly', 'Term', 'Extra interest'],
      rows: options,
      rowHighlights: options.map((_, i) =>
        outcome === 'arrangement' && i === 1 ? 'success' : null
      )
    }
  });

  const dueBy = addDays(received, 21);
  const remaining = 21 - daysOpen;
  t.add({
    type: 'table',
    name: 'Obligations',
    public: true,
    output: {
      columns: ['Requirement', 'Due', 'Status'],
      rows: [
        ['Pause collections and default notices', isoDate(received), 'Done'],
        ['Acknowledge the request', isoDate(addDays(received, 1)), 'Done'],
        [
          'Respond with a decision (s72 NCC)',
          isoDate(dueBy),
          remaining > 0
            ? `Done - ${remaining} days to spare`
            : 'Done on the day'
        ],
        [
          'Give written reasons if declined',
          isoDate(dueBy),
          outcome === 'declined' ? 'Done' : 'Not needed'
        ]
      ],
      rowHighlights: [null, null, remaining <= 2 ? 'warn' : 'success', null]
    },
    ...(remaining <= 2 && {
      alerts: [
        {
          label: 'Responded close to the 21-day limit',
          level: 'warn',
          checks: [{ target: 'Days open', value: daysOpen }]
        }
      ]
    })
  });

  t.add({
    type: 'message',
    name: 'Outcome',
    public: true,
    level: outcome === 'declined' ? 'warn' : 'info',
    text:
      outcome === 'arrangement'
        ? `Arrangement agreed: repayments of ${options[1][1]} a month for 6 months. Collections stay paused and the customer's credit report shows a hardship flag, not arrears.`
        : outcome === 'more information'
          ? 'Asked the customer for a statement of income - the 21 days restart when it arrives.'
          : 'Declined: the reduced repayment wouldn’t clear the loan within a reasonable time. Reasons sent in writing with AFCA details.'
  });
  return t;
}

const COMPLAINTS = [
  {
    category: 'Decline decision',
    text: 'I was declined for a car loan and nobody can tell me why. My credit is fine.'
  },
  {
    category: 'Fees and charges',
    text: 'I was charged a dishonour fee while I was on a hardship arrangement.'
  },
  {
    category: 'Interest rate',
    text: 'My friend got a lower rate than me for the same loan. Why was I charged more?'
  },
  {
    category: 'Service',
    text: 'I’ve been waiting three weeks for my loan documents.'
  }
];

// A complaint under IDR (RG 271): acknowledged within a business day,
// resolved within 30 days.
function complaint(at: Date): Trace {
  const lender = pickLender();
  const complaintId = ref('CMP');
  const linkedApplication = ref('APP');
  const { category, text } = pick(COMPLAINTS);
  const daysOpen = int(0, 32);
  const received = addDays(at, -daysOpen);
  const resolved = daysOpen > 3 && chance(0.7);
  const overdue = !resolved && daysOpen > 30;
  const stage = resolved ? 'resolved' : overdue ? 'overdue' : 'open';

  const t = new Trace('Complaint (IDR)', {
    Lender: lender.name,
    'Complaint ID': complaintId,
    Category: category,
    'Days open': daysOpen,
    Stage: sentence(stage)
  });

  t.add({
    type: 'json',
    name: 'Complaint',
    public: true,
    input: {
      complaintId,
      received: isoDate(received),
      channel: pick(['email', 'phone', 'web form']),
      customerSays: text
    }
  });

  t.add({
    type: 'llm',
    name: 'Classify complaint',
    durationMs: int(700, 1900),
    input: {
      provider: 'anthropic',
      model: HAIKU,
      system:
        'Classify this customer message under RG 271: is it a complaint, its category, and any application or account it refers to. Reply with JSON.',
      prompt: text
    },
    output: {
      response: {
        isComplaint: true,
        category,
        refersTo:
          category === 'Decline decision' || category === 'Interest rate'
            ? linkedApplication
            : null,
        systemic: false
      },
      ...llmUsage(250, 500, 40, 80),
      stopReason: 'end_turn'
    }
  });

  if (category === 'Decline decision' || category === 'Interest rate') {
    t.add({
      type: 'db',
      name: 'Find the original decision',
      description:
        'The credit assessment trace is the evidence for the response',
      durationMs: int(4, 30),
      metadata: { table: 'traces', queryType: 'sql' },
      public: true,
      input: {
        query:
          "SELECT id, metadata->>'decision', metadata->>'reason' FROM credit_assessments WHERE application_id = $1",
        params: [linkedApplication]
      },
      output: {
        applicationId: linkedApplication,
        decision: category === 'Decline decision' ? 'declined' : 'approved',
        reason:
          category === 'Decline decision'
            ? 'Monthly surplus at assessment rate'
            : 'Risk-based pricing on credit score'
      }
    });
  }

  const ackDue = addDays(received, 1);
  const responseDue = addDays(received, 30);
  t.add({
    type: 'table',
    name: 'IDR timeframes',
    public: true,
    output: {
      columns: ['Step', 'Due', 'Status'],
      rows: [
        ['Acknowledge', isoDate(ackDue), 'Done'],
        [
          'Final response',
          isoDate(responseDue),
          resolved
            ? 'Done'
            : overdue
              ? `${daysOpen - 30} days overdue`
              : `${30 - daysOpen} days left`
        ],
        [
          'Tell the customer about AFCA',
          isoDate(responseDue),
          resolved ? 'Done' : 'With final response'
        ]
      ],
      rowHighlights: [
        null,
        resolved
          ? 'success'
          : overdue
            ? 'danger'
            : daysOpen >= 25
              ? 'warn'
              : null,
        null
      ]
    },
    ...(overdue
      ? { alerts: [{ label: 'Past the 30-day IDR limit', level: 'error' }] }
      : !resolved && daysOpen >= 25
        ? {
            alerts: [{ label: 'IDR response due within 5 days', level: 'warn' }]
          }
        : {})
  });

  if (resolved) {
    t.add({
      type: 'message',
      name: 'Resolution',
      public: true,
      level: 'info',
      text:
        category === 'Fees and charges'
          ? 'Fee refunded and waived for the rest of the arrangement. Final response sent with AFCA details.'
          : category === 'Decline decision'
            ? 'Explained the decision using the assessment: surplus fell short of policy at the buffered rate. Final response sent with AFCA details.'
            : 'Final response sent with AFCA details.'
    });
  }
  return t;
}

// A repayment's direct debit; a bounce isn't charged a fee in hardship.
function repayment(): Trace {
  const lender = pickLender();
  const accountId = ref('LN');
  const amount = money(rand(180, 1400));
  const dishonoured = chance(0.08);
  const inHardship = dishonoured && chance(0.4);

  const t = new Trace('Repayment', {
    Lender: lender.name,
    'Account ID': accountId,
    Amount: amount,
    Result: dishonoured ? 'Dishonoured' : 'Paid'
  });
  t.add({
    type: 'json',
    name: 'Direct debit result',
    public: true,
    input: {
      event: 'debit.settled',
      accountId,
      amount,
      result: dishonoured ? 'dishonoured' : 'paid',
      ...(dishonoured && { returnReason: 'Refer to customer' })
    },
    ...(dishonoured && {
      alerts: [{ label: 'Repayment dishonoured', level: 'warn' }]
    })
  });
  t.add({
    type: 'db',
    name: 'Post to loan ledger',
    durationMs: int(3, 30),
    metadata: { table: 'ledger_entries', queryType: 'sql' },
    input: {
      query:
        'INSERT INTO ledger_entries (account_id, type, amount) VALUES ($1, $2, $3)',
      params: [accountId, dishonoured ? 'dishonour' : 'repayment', amount]
    },
    output: { rowCount: 1 }
  });
  if (dishonoured) {
    t.add({
      type: 'message',
      name: 'Dishonour handling',
      public: true,
      level: inHardship ? 'info' : 'warn',
      text: inHardship
        ? 'Customer is on a hardship arrangement - no dishonour fee, no retry, account manager notified.'
        : 'Dishonour fee of $15 applied. Retry scheduled in 3 days and the customer told by SMS.'
    });
  }
  return t;
}

// Overnight AML/CTF monitoring for one lender.
function amlMonitoring(lender: Lender, at: Date): Trace {
  const t = new Trace('AML transaction monitoring', {
    Lender: lender.name,
    Date: isoDate(addDays(at, -1))
  });
  const scanned = int(8000, 26000);
  t.add({
    type: 'db',
    name: "Load yesterday's transactions",
    durationMs: int(400, 2200),
    metadata: { table: 'transactions', queryType: 'sql' },
    input: {
      query:
        'SELECT id, account_id, type, amount, channel FROM transactions WHERE lender = $1 AND posted_at::date = $2',
      params: [lender.id, isoDate(addDays(at, -1))]
    },
    output: { rowCount: scanned }
  });

  const structuring = chance(0.2);
  const ttrs = Array.from({ length: int(0, 4) }, () => [
    ref('TX'),
    ref('AC'),
    pick(['Cash deposit', 'Cash withdrawal']),
    aud(int(10000, 24000)),
    pick(['Branch', 'Agency'])
  ]);
  const flagged = [
    ...(structuring
      ? [
          [
            ref('AC'),
            'Structuring',
            `${int(3, 5)} cash deposits of ${aud(int(9200, 9900))} in 48 hours`,
            'High'
          ]
        ]
      : []),
    ...Array.from({ length: int(0, 2) }, () => [
      ref('AC'),
      pick(['Rapid movement', 'Unusual international transfer']),
      pick([
        'Funds in and out within 2 hours',
        `${aud(int(6000, 20000))} to a new overseas payee`
      ]),
      'Medium'
    ])
  ];

  t.add({
    type: 'table',
    name: 'Threshold transactions',
    description:
      'Cash of $10,000 or more - reported to AUSTRAC within 10 business days',
    public: true,
    output: {
      columns: ['Transaction', 'Account', 'Type', 'Amount', 'Channel'],
      rows: ttrs,
      summary: [{ text: `${ttrs.length} to report` }]
    }
  });
  t.add({
    type: 'table',
    name: 'Flagged for review',
    public: true,
    output: {
      columns: ['Account', 'Rule', 'Pattern', 'Risk'],
      rows: flagged,
      rowHighlights: flagged.map((f) => (f[3] === 'High' ? 'danger' : 'warn')),
      summary: [
        { text: `${scanned.toLocaleString('en-AU')} transactions scanned` },
        {
          text: flagged.length
            ? `${flagged.length} flagged`
            : 'Nothing flagged',
          highlight: flagged.length ? 'warn' : 'success'
        }
      ]
    },
    ...(structuring && {
      alerts: [
        {
          label: 'Possible structuring - suspicious matter review',
          level: 'error'
        }
      ]
    })
  });
  if (ttrs.length) {
    t.add({
      type: 'http',
      name: 'Lodge threshold transaction reports',
      durationMs: int(800, 3000),
      input: {
        method: 'POST',
        url: 'https://reporting.example.com/austrac/ttr/batch',
        headers: { authorization: { __redacted: true } },
        content_type: 'json',
        body: { lender: lender.id, reports: ttrs.length }
      },
      output: {
        status: 202,
        content_type: 'json',
        body: { batchId: randomUUID(), accepted: ttrs.length }
      }
    });
  }
  return t;
}

// The morning summary of yesterday's decisions for one lender.
function dailyCreditReport(lender: Lender, at: Date): Trace {
  const day = addDays(at, -1);
  const label = isoDate(day);
  const decided = Math.max(3, Math.round(28 * lender.weight * rand(0.7, 1.3)));
  const approvalRate = rand(0.58, 0.74);
  const approved = Math.round(decided * approvalRate);

  const t = new Trace('Daily credit report', {
    Lender: lender.name,
    'Report date': label,
    Decided: decided,
    Approved: approved
  });
  t.add({
    type: 'db',
    name: 'Aggregate decisions',
    durationMs: int(80, 600),
    metadata: { table: 'credit_assessments', queryType: 'sql' },
    input: {
      query:
        'SELECT product, decision, count(*), sum(amount) FROM credit_assessments WHERE lender = $1 AND decided_at::date = $2 GROUP BY 1, 2',
      params: [lender.id, label]
    },
    output: { rowCount: 12 }
  });

  t.group('Summary', undefined, (g) => {
    t.add(
      {
        type: 'table',
        name: 'Decisions by product',
        public: true,
        output: {
          columns: ['Product', 'Approved', 'Declined', 'Referred', 'Funded'],
          rows: PRODUCTS.map((p) => {
            const n = int(0, Math.ceil(decided / 2));
            const a = Math.round(n * approvalRate);
            return [
              p.name,
              a,
              Math.round((n - a) * 0.7),
              Math.round((n - a) * 0.3),
              aud(a * int(9, 30) * 1000)
            ];
          }),
          summary: [
            { text: `${decided} decisions` },
            {
              text: `${Math.round(approvalRate * 100)}% approved`,
              highlight: 'info'
            }
          ]
        }
      },
      g
    );
    const labels = Array.from({ length: 14 }, (_, i) =>
      addDays(day, i - 13).toLocaleDateString('en-AU', {
        day: 'numeric',
        month: 'short'
      })
    );
    t.add(
      {
        type: 'chart',
        name: 'Approval rate, 14 days',
        public: true,
        output: {
          type: 'line',
          labels,
          series: [
            {
              name: 'Approval rate %',
              data: labels.map((_, i) =>
                i === 13 ? Math.round(approvalRate * 100) : int(56, 76)
              )
            }
          ],
          referenceLines: [{ value: 60, label: 'Appetite floor' }]
        }
      },
      g
    );
    t.add(
      {
        type: 'chart',
        name: 'Decline reasons',
        public: true,
        output: {
          type: 'pie',
          labels: [
            'Serviceability',
            'Credit score',
            'Defaults',
            'Debt to income'
          ],
          series: [{ data: [int(4, 9), int(2, 6), int(1, 3), int(0, 2)] }]
        }
      },
      g
    );
  });

  t.add({
    type: 'llm',
    name: 'Write commentary',
    durationMs: int(2500, 6000),
    input: {
      provider: 'anthropic',
      model: SONNET,
      system:
        "Write three plain-English sentences on yesterday's credit decisions for the lender's credit committee.",
      prompt: JSON.stringify({
        decided,
        approved,
        approvalRate: money(approvalRate)
      })
    },
    output: {
      response: `${decided} applications were decided and ${approved} approved (${Math.round(approvalRate * 100)}%), in line with the 14-day trend. Serviceability remains the most common reason for decline, mostly on debt consolidation. No policy overrides were recorded.`,
      ...llmUsage(400, 700, 60, 110),
      stopReason: 'end_turn'
    }
  });
  return t;
}

// The credit policy update. It carries no lender, so portals see it as a
// shared workflow.
function policyUpdate(): Trace {
  const t = new Trace('Credit policy update', {
    From: 'v4.2',
    To: 'v4.3',
    'Approved by': 'Credit Risk Committee'
  });
  t.add({
    type: 'table',
    name: 'Changes',
    public: true,
    output: {
      columns: ['Rule', 'Check', 'v4.2', 'v4.3'],
      rows: [
        ['CR-01', 'Minimum credit score', '580', '600'],
        ['SV-01', 'Minimum monthly surplus', '$250', '$300'],
        ['VC-01', 'Gambling spend referral', '15% of income', '10% of income']
      ],
      cellHighlights: [
        [null, null, null, 'info'],
        [null, null, null, 'info'],
        [null, null, null, 'info']
      ]
    }
  });
  t.add({
    type: 'json',
    name: 'Back-test',
    description: 'v4.3 replayed over the last 90 days of applications',
    public: true,
    output: {
      applications: 2316,
      decisionsChanged: 41,
      approvalRate: { before: 0.668, after: 0.655 },
      projectedLossRate: { before: 0.0182, after: 0.0161 }
    }
  });
  t.add({
    type: 'message',
    name: 'Policy live',
    public: true,
    level: 'info',
    text: 'Policy v4.3 is live for every lender. Applications in progress keep the policy they started under.'
  });
  return t;
}

// --- scheduling ---

// Mostly business hours, with an evening bump.
const HOUR_WEIGHTS = [
  0.3, 0.2, 0.1, 0.1, 0.1, 0.3, 0.8, 2, 4, 6, 6, 6, 5, 6, 6, 5, 5, 4, 3, 4, 4,
  3, 2, 1
];
function randomTimeOn(day: Date): Date {
  const total = HOUR_WEIGHTS.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  let hour = 0;
  while (r > HOUR_WEIGHTS[hour]) {
    r -= HOUR_WEIGHTS[hour];
    hour++;
  }
  const at = new Date(day);
  at.setHours(hour, int(0, 59), int(0, 59), int(0, 999));
  return at;
}
function timeOn(day: Date, hour: number, minute: number): Date {
  const at = new Date(day);
  at.setHours(hour, minute, int(0, 59), int(0, 999));
  return at;
}

const DAILY_VOLUME: [(at: Date) => Trace, number][] = [
  [creditAssessment, 28],
  [repayment, 16],
  [complaint, 3],
  [hardshipRequest, 2]
];

function planTraces(): { at: Date; trace: Trace }[] {
  const planned: { at: Date; trace: Trace }[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let d = days - 1; d >= 0; d--) {
    const day = new Date(today);
    day.setDate(day.getDate() - d);
    // A little day-to-day variation, quieter on weekends.
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    const dayFactor = scale * rand(0.75, 1.25) * (weekend ? 0.5 : 1);
    for (const [make, perDay] of DAILY_VOLUME) {
      const n = Math.round(perDay * dayFactor);
      for (let i = 0; i < n; i++) {
        const at = randomTimeOn(day);
        planned.push({ at, trace: make(at) });
      }
    }
    for (const lender of LENDERS) {
      const aml = timeOn(day, 2, int(0, 20));
      planned.push({ at: aml, trace: amlMonitoring(lender, aml) });
      const report = timeOn(day, 7, 0);
      planned.push({ at: report, trace: dailyCreditReport(lender, report) });
    }
  }
  planned.push({ at: POLICY_UPDATE_AT, trace: policyUpdate() });
  const now = Date.now();
  return planned.filter((p) => p.at.getTime() <= now);
}

// --- main ---

// Record sets, created unless one by that name exists.
async function seedRecordSets(project: { id: string; teamOwner: string }) {
  const meta = (
    key: string,
    type: 'id' | 'text' | 'number' | 'money',
    group: 'input' | 'output'
  ) => ({
    key: key.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    label: key,
    description: '',
    group,
    type,
    source: { kind: 'metadata' as const, key }
  });
  const sets = [
    {
      name: 'Credit decisions',
      definition: {
        scope: [
          {
            field: 'name' as const,
            op: 'is' as const,
            value: 'Credit assessment'
          }
        ],
        grain: { kind: 'trace' as const },
        fields: [
          meta('Application ID', 'id', 'input'),
          meta('Lender', 'text', 'input'),
          meta('Product', 'text', 'input'),
          { ...meta('Amount', 'money', 'input'), sortable: true },
          meta('Channel', 'text', 'input'),
          meta('Credit score', 'number', 'output'),
          meta('Surplus', 'money', 'output'),
          meta('Decision', 'text', 'output'),
          meta('Reason', 'text', 'output'),
          meta('Policy', 'text', 'output')
        ],
        retention: '2y' as const
      }
    },
    {
      name: 'Hardship requests',
      definition: {
        scope: [
          {
            field: 'name' as const,
            op: 'is' as const,
            value: 'Hardship request'
          }
        ],
        grain: { kind: 'trace' as const },
        fields: [
          meta('Request ID', 'id', 'input'),
          meta('Lender', 'text', 'input'),
          meta('Reason', 'text', 'input'),
          {
            ...meta('Days open', 'number', 'output'),
            sortable: true
          },
          meta('Outcome', 'text', 'output')
        ],
        retention: '2y' as const
      }
    },
    {
      name: 'Complaints',
      definition: {
        scope: [
          {
            field: 'name' as const,
            op: 'is' as const,
            value: 'Complaint (IDR)'
          }
        ],
        grain: { kind: 'trace' as const },
        fields: [
          meta('Complaint ID', 'id', 'input'),
          meta('Lender', 'text', 'input'),
          meta('Category', 'text', 'input'),
          {
            ...meta('Days open', 'number', 'output'),
            sortable: true
          },
          meta('Stage', 'text', 'output')
        ],
        retention: '2y' as const
      }
    }
  ];

  const existing = new Set(
    (
      await db
        .select({ name: recordSets.name })
        .from(recordSets)
        .where(eq(recordSets.project, project.id))
    ).map((r) => r.name)
  );
  for (const { name, definition } of sets) {
    if (existing.has(name)) {
      console.log(`The "${name}" record set already exists - left as it is.`);
      continue;
    }
    await createRecordSet({
      projectId: project.id,
      userId: project.teamOwner,
      name,
      definition
    });
    console.log(`Created the "${name}" record set.`);
  }
  // Indexes build in the background; wait before the pool closes.
  await indexSyncsSettled();
}

// Tidewell Mutual's portal. Created once, then updated on later runs.
const TIDEWELL_LOGO = `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="200" viewBox="0 0 820 200">
  <g fill="none" stroke="#D4A85A" stroke-width="6" stroke-linecap="round">
    <path d="M40 168V92a60 60 0 0 1 120 0v76"/>
    <path d="M64 168V96a36 36 0 0 1 72 0v72"/>
    <path d="M28 168h144"/>
    <path d="M76 126c8-7 16-7 24 0s16 7 24 0"/>
    <path d="M76 148c8-7 16-7 24 0s16 7 24 0"/>
  </g>
  <text x="206" y="118" font-family="Georgia, 'Times New Roman', serif" font-size="78" letter-spacing="9" fill="#F4EDE0">TIDEWELL</text>
  <text x="210" y="162" font-family="Helvetica Neue, Arial, sans-serif" font-size="22" font-weight="600" letter-spacing="15" fill="#D4A85A">MUTUAL BANK</text>
</svg>`;

async function seedPortal(project: {
  id: string;
  slug: string;
  teamId: string;
  teamSlug: string;
}) {
  const lender = LENDERS[0];
  let logo: string | null = null;
  try {
    const buffer = await sharp(Buffer.from(TIDEWELL_LOGO)).png().toBuffer();
    ({ hash: logo } = await uploadBrandingAsset({
      teamSlug: project.teamSlug,
      buffer,
      contentType: 'image/png'
    }));
  } catch (err) {
    console.warn(
      `Couldn't upload the portal's logo, so it shows its name instead: ${(err as Error).message}`
    );
  }

  const portal = {
    name: lender.name,
    description:
      'Every credit decision, hardship request and complaint we handle for you - with the working shown.',
    branding: {
      logo,
      background: '#0B1A2B',
      card: '#10233A',
      accent: '#D4A85A'
    },
    dateUpdated: new Date()
  };
  const link = {
    label: 'Lending operations',
    metadataFilter: { Lender: lender.name },
    sharedWorkflows: ['Credit policy update'],
    dateUpdated: new Date()
  };
  const [existing] = await db
    .select({ id: portals.id })
    .from(portals)
    .where(and(eq(portals.team, project.teamId), eq(portals.slug, lender.id)));
  const [{ id: portalId }] = existing
    ? await db
        .update(portals)
        .set(portal)
        .where(eq(portals.id, existing.id))
        .returning({ id: portals.id })
    : await db
        .insert(portals)
        .values({ ...portal, team: project.teamId, slug: lender.id })
        .returning({ id: portals.id });
  const [{ id }] = await db
    .insert(portalProjects)
    .values({
      ...link,
      portal: portalId,
      project: project.id,
      team: project.teamId,
      slug: 'lending'
    })
    .onConflictDoUpdate({
      target: [portalProjects.portal, portalProjects.project],
      set: link
    })
    .returning({ id: portalProjects.id });
  await db.execute(markPortalChange(id));
  console.log(
    `${existing ? 'Updated' : 'Created'} the ${lender.name} portal: http://${project.teamSlug}.localhost:5173/${lender.id}`
  );
}

async function resolveProject() {
  const rows = await db
    .select({
      id: projects.id,
      slug: projects.slug,
      name: projects.name,
      teamId: teams.id,
      teamName: teams.name,
      teamSlug: teams.slug,
      teamOwner: teams.owner
    })
    .from(projects)
    .innerJoin(teams, eq(projects.team, teams.id))
    .where(
      values.project
        ? or(
            // Only compare ids when the arg could be one - uuid casts throw.
            /^[0-9a-f-]{36}$/i.test(values.project)
              ? eq(projects.id, values.project)
              : undefined,
            eq(projects.slug, values.project),
            eq(projects.name, values.project)
          )
        : undefined
    )
    .orderBy(desc(projects.dateCreated));

  if (rows.length === 1) {
    return rows[0];
  }
  if (rows.length === 0) {
    throw new Error(
      values.project
        ? `No project matches "${values.project}"`
        : 'No projects found - create one in the dashboard first'
    );
  }
  const list = rows
    .map(
      (r) => `  ${r.slug.padEnd(24)} ${r.id}  (${r.name}, team ${r.teamName})`
    )
    .join('\n');
  throw new Error(
    `Multiple projects found - pick one with --project <id|slug>:\n${list}`
  );
}

try {
  const project = await resolveProject();
  console.log(
    `Seeding ${project.name} (${project.slug}) with ${days} days of traces`
  );

  // Validate everything first so a bad payload can't half-seed the project.
  const planned = planTraces()
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map(({ at, trace }) => ({ at, body: parseIngestBody(trace.build()) }));
  const spanCount = planned.reduce((n, p) => n + p.body.spans.length, 0);

  if (values['dry-run']) {
    console.log(
      `Dry run - ${planned.length} traces, ${spanCount} spans validated.`
    );
  } else {
    // Rollups skip days before the project was created, so backdate it to
    // the earliest seeded run.
    if (planned.length > 0) {
      await db
        .update(projects)
        .set({ dateCreated: planned[0].at })
        .where(
          and(
            eq(projects.id, project.id),
            gt(projects.dateCreated, planned[0].at)
          )
        );
    }

    const { persistIngestedTrace } = createIngestFunctions(db);
    const entitlements = await getTeamEntitlements(db, project.teamId);
    const BATCH = 10;
    for (let i = 0; i < planned.length; i += BATCH) {
      await Promise.all(
        planned.slice(i, i + BATCH).map(({ at, body }) =>
          persistIngestedTrace(
            body,
            {
              projectId: project.id,
              sandbox: false,
              teamId: project.teamId,
              maxRetentionDays: entitlements.maxRetentionDays
            },
            {
              traceId: randomUUID(),
              spanIds: body.spans.map(() => randomUUID())
            },
            at
          )
        )
      );
      process.stdout.write(
        `\r  ${Math.min(i + BATCH, planned.length)}/${planned.length} traces`
      );
    }
    console.log(`\nDone - ${planned.length} traces, ${spanCount} spans.`);
    if (values.records) {
      await seedRecordSets(project);
      if (!entitlements.features.auditRecords) {
        console.log(
          "The team's entitlements don't include record sets - they'll show once they do."
        );
      }
    }
    if (values.portal) {
      await seedPortal(project);
      if (!entitlements.features.portals) {
        console.log(
          "The team's entitlements don't include portals - it'll open once they do."
        );
      }
    }
    console.log(
      'Run `pnpm --filter db summarise` to roll them up for reports.'
    );
  }
} finally {
  await pool.end();
}
