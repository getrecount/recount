// Built-in templates; "Use template" copies one into report_templates.

import type { TemplateDefinition, Threshold } from './definition';

export type DefaultTemplate = {
  key: 'monthly_health' | 'exceptions_log' | 'activity_record' | 'team_digest';
  name: string;
  description: string;
  definition: TemplateDefinition;
};

// Worth a look at 1%, worth acting on at 5%.
const FAILURE_RATE: Threshold = {
  direction: 'above',
  warn: 0.01,
  critical: 0.05
};

const SUMMARY =
  '{{runs}} in {{period}}{{runsVsPrevious}}. {{failureSentence}} {{attentionSentence}}';

export const DEFAULT_TEMPLATES: DefaultTemplate[] = [
  {
    key: 'monthly_health',
    name: 'Monthly health',
    description:
      'Volume, failures and speed for the month, compared with the month before.',
    definition: {
      scope: [],
      period: { kind: 'previous_month' },
      blocks: [
        { id: 'cover', type: 'cover', title: 'Monthly health report' },
        { id: 'summary', type: 'summary', text: SUMMARY },
        { id: 'attention', type: 'needs_attention' },
        {
          id: 'headline',
          type: 'kpis',
          tiles: [
            { series: { aggregate: 'count' } },
            { series: { aggregate: 'error_rate', thresholds: FAILURE_RATE } },
            { series: { aggregate: 'p95_duration' } },
            { series: { aggregate: 'active_workflows' } }
          ]
        },
        {
          id: 'daily',
          type: 'chart',
          title: 'Runs and failures by day',
          // The rate series draws as a line on its own axis.
          kind: 'bar',
          query: {
            groupBy: { time: 'day' },
            series: [{ aggregate: 'count' }, { aggregate: 'error_rate' }]
          }
        },
        {
          id: 'by-failure-rate',
          type: 'table',
          title: 'Workflows by failure rate',
          query: {
            groupBy: 'name',
            series: [
              { aggregate: 'count' },
              { aggregate: 'error_rate', thresholds: FAILURE_RATE },
              { aggregate: 'p95_duration' }
            ],
            sort: { by: 1, dir: 'desc' },
            limit: 10
          }
        },
        {
          id: 'slowest',
          type: 'table',
          title: 'Slowest workflows',
          query: {
            groupBy: 'name',
            series: [
              { aggregate: 'p95_duration' },
              { aggregate: 'p50_duration' },
              { aggregate: 'count' }
            ],
            sort: { by: 0, dir: 'desc' },
            limit: 5,
            compare: false
          }
        },
        { id: 'changes', type: 'changes', title: 'What changed' }
      ]
    }
  },
  {
    key: 'exceptions_log',
    name: 'Exceptions log',
    description:
      'Every failure in the period, grouped by cause, with the runs it affected.',
    definition: {
      scope: [],
      period: { kind: 'previous_month' },
      blocks: [
        { id: 'cover', type: 'cover', title: 'Exceptions log' },
        {
          id: 'headline',
          type: 'kpis',
          tiles: [
            { series: { aggregate: 'error_count' } },
            { series: { aggregate: 'warn_count' } },
            { series: { aggregate: 'distinct_error_reasons' } },
            { series: { aggregate: 'new_error_reasons' } }
          ]
        },
        {
          id: 'failures',
          type: 'exceptions',
          title: 'Failures by cause',
          status: 'error',
          limit: 50,
          appendix: true
        },
        {
          id: 'warnings',
          type: 'exceptions',
          title: 'Warnings by cause',
          status: 'warn',
          limit: 20,
          appendix: false
        },
        {
          id: 'by-environment',
          type: 'table',
          title: 'Failures by environment',
          query: {
            groupBy: 'environment',
            series: [{ aggregate: 'error_count' }, { aggregate: 'error_rate' }],
            sort: { by: 0, dir: 'desc' }
          }
        },
        {
          id: 'retention-note',
          type: 'text',
          markdown:
            'Run IDs link to full run details only while each run is retained. This report, including its list of affected runs, is kept separately, for as long as its retention setting allows.'
        }
      ]
    }
  },
  {
    key: 'activity_record',
    name: 'Activity log',
    description:
      'Everything that ran in the period, broken down by workflow and by week.',
    definition: {
      scope: [],
      period: { kind: 'previous_month' },
      blocks: [
        { id: 'cover', type: 'cover', title: 'Activity log' },
        {
          id: 'summary',
          type: 'summary',
          text: '{{runs}} in {{period}}{{runsVsPrevious}}.'
        },
        {
          id: 'headline',
          type: 'kpis',
          tiles: [
            { series: { aggregate: 'count' } },
            { series: { aggregate: 'successful_count' } },
            { series: { aggregate: 'active_workflows' } },
            { series: { aggregate: 'active_days' } }
          ]
        },
        {
          id: 'by-workflow',
          type: 'table',
          title: 'Activity by workflow',
          query: {
            groupBy: 'name',
            series: [
              { aggregate: 'count' },
              { aggregate: 'success_rate' },
              { aggregate: 'last_seen' }
            ],
            sort: { by: 0, dir: 'desc' },
            limit: 20
          }
        },
        {
          id: 'weekly',
          type: 'chart',
          title: 'Runs by week',
          kind: 'bar',
          query: {
            groupBy: { time: 'week' },
            series: [{ aggregate: 'count' }]
          }
        },
        { id: 'changes', type: 'changes', title: 'What changed' }
      ]
    }
  },
  {
    key: 'team_digest',
    name: 'Weekly team digest',
    description:
      'A one-page internal summary of last week: what needs attention, new errors and what changed.',
    definition: {
      scope: [],
      period: { kind: 'previous_week' },
      blocks: [
        { id: 'summary', type: 'summary', text: SUMMARY },
        { id: 'attention', type: 'needs_attention' },
        {
          id: 'headline',
          type: 'kpis',
          tiles: [
            { series: { aggregate: 'count' } },
            { series: { aggregate: 'error_rate', thresholds: FAILURE_RATE } },
            { series: { aggregate: 'p95_duration' } },
            { series: { aggregate: 'new_error_reasons' } }
          ]
        },
        {
          id: 'failures',
          type: 'exceptions',
          title: 'Failures by cause',
          status: 'error',
          limit: 10,
          appendix: false
        },
        { id: 'changes', type: 'changes', title: 'What changed' }
      ]
    }
  }
];

export function defaultTemplate(key: DefaultTemplate['key']): DefaultTemplate {
  const template = DEFAULT_TEMPLATES.find((t) => t.key === key);
  if (!template) {
    throw new Error(`No default template "${key}"`);
  }
  return template;
}
