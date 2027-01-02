import { useState } from 'react';

import { useAuth } from '@/auth';
import {
  saveAlertRule,
  type AlertRule,
  type AlertRuleInput
} from '@/api/alertRules';
import { ApiError } from '@/api/client';
import Button from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import Modal from '@/components/Modal';
import NamesField from '@/components/NamesField';
import Radio from '@/components/Radio';
import type { TeamMember } from '@/types/member';
import { personName } from '@/utils/person';

const legend = 'mb-2 text-sm font-medium text-text-secondary';

export default function AlertRuleModal({
  teamSlug,
  projectSlug,
  rule,
  members,
  environments,
  workflows,
  onSaved,
  onClose
}: {
  teamSlug: string;
  projectSlug: string;
  // Null to create one.
  rule: AlertRule | null;
  // Active ones: an invitation can't be emailed.
  members: TeamMember[];
  environments: string[];
  workflows: string[];
  onSaved: () => void;
  onClose: () => void;
}) {
  const { getToken } = useAuth();
  const [input, setInput] = useState<AlertRuleInput>(
    rule
      ? {
          level: rule.level,
          environments: rule.environments,
          workflows: rule.workflows,
          frequency: rule.frequency,
          recipients: rule.recipients
        }
      : {
          level: 'error',
          environments: null,
          workflows: null,
          frequency: 'new',
          recipients: []
        }
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (next: Partial<AlertRuleInput>) =>
    setInput((prev) => ({ ...prev, ...next }));
  // Leaves out anyone who has since left.
  const recipients = members
    .map((m) => m.id)
    .filter((id) => input.recipients.includes(id));

  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (recipients.length === 0) {
      setError('Choose someone to email.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      await saveAlertRule(
        token,
        teamSlug,
        projectSlug,
        { ...input, recipients },
        rule?.id
      );
      onSaved();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status < 500
          ? err.message
          : "Couldn't save the rule. Try again."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={rule ? 'Edit alert rule' : 'New alert rule'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saving} onClick={() => void save()}>
            {rule ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <form onSubmit={save} className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-2">
          <legend className={legend}>Email about</legend>
          <Radio
            name="level"
            checked={input.level === 'error'}
            onChange={() => change({ level: 'error' })}
          >
            Errors
          </Radio>
          <Radio
            name="level"
            checked={input.level === 'warn'}
            onChange={() => change({ level: 'warn' })}
          >
            Errors and warnings
          </Radio>
        </fieldset>

        <div className="grid gap-5 sm:grid-cols-2">
          <NamesField
            id="alert-environments"
            label="Environments"
            placeholder="All environments"
            names={input.environments ?? []}
            suggestions={environments}
            onChange={(names) =>
              change({ environments: names.length > 0 ? names : null })
            }
          />
          <NamesField
            id="alert-workflows"
            label="Workflows"
            placeholder="All workflows"
            names={input.workflows ?? []}
            suggestions={workflows}
            onChange={(names) =>
              change({ workflows: names.length > 0 ? names : null })
            }
          />
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className={legend}>How often</legend>
          <Radio
            name="frequency"
            checked={input.frequency === 'new'}
            onChange={() => change({ frequency: 'new' })}
          >
            When an issue starts or comes back
          </Radio>
          <Radio
            name="frequency"
            checked={input.frequency === 'every'}
            onChange={() => change({ frequency: 'every' })}
          >
            Whenever a run is affected
          </Radio>
          <p className="text-xs text-text-muted">
            {input.frequency === 'new'
              ? "An issue that's already open isn't emailed until it's resolved and happens again, or comes back after a quiet week."
              : 'For when each one needs someone to act on it, such as a failed payment.'}{' '}
            At most one email every 15 minutes, with everything since the last.
          </p>
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className={legend}>Who to email</legend>
          {members.map((member) => (
            <label
              key={member.id}
              className="flex items-center gap-2 text-sm text-text-primary"
            >
              <input
                type="checkbox"
                checked={recipients.includes(member.id)}
                onChange={(e) =>
                  change({
                    recipients: e.target.checked
                      ? [...recipients, member.id]
                      : recipients.filter((id) => id !== member.id)
                  })
                }
              />
              {personName(member)}
              <span className="text-text-muted">{member.email}</span>
            </label>
          ))}
        </fieldset>
        {error && <ErrorMessage message={error} />}
      </form>
    </Modal>
  );
}
