import { useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { Plus, Trash2 } from 'lucide-react';
import { useAuth } from '@/auth';

import { ApiError } from '@/api/client';
import {
  createLookup,
  updateLookup,
  type Lookup,
  type LookupInput
} from '@/api/lookups';
import Button, { iconButtonClassName } from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import FormField from '@/components/FormField';
import Modal from '@/components/Modal';
import Radio from '@/components/Radio';
import { fieldClassName } from '@/components/fieldStyles';
import LookupSetup from '@/components/lookups/LookupSetup';

// As the API allows (services/lookups.ts).
const MAX_ENVIRONMENT_URLS = 10;
const MAX_OTHER_KEYS = 9;

const KIND_HINTS = {
  fetch:
    "The viewer's browser asks your endpoint for the record and shows it beside the trace. It never passes through Recount.",
  link: 'Opens a page in a new tab.'
} as const;

const URL_HINTS = {
  fetch:
    "Put {value} where the value goes, or leave it out: it's also in the request's token.",
  link: 'Put {value} where the value goes.'
} as const;

const URL_HINTS_WITH_KEYS = {
  fetch:
    "Put {value} where the value goes, and any other key by name, such as {Customer code}. Or leave them out: they're all in the request's token.",
  link: 'Put {value} where the value goes, and any other key by name, such as {Customer code}.'
} as const;

// A field array needs each row to be an object.
type FormValues = Omit<LookupInput, 'otherKeys'> & {
  otherKeys: { key: string }[];
};

const URL_NOUNS = { fetch: 'endpoint', link: 'URL' } as const;

const URL_PLACEHOLDERS = {
  fetch: 'https://api.example.com/recount/customers/{value}',
  link: 'https://admin.example.com/accounts/{value}'
} as const;

function formValues(lookup: Lookup | null): FormValues {
  return lookup
    ? {
        kind: lookup.kind,
        label: lookup.label,
        metadataKey: lookup.metadataKey,
        otherKeys: lookup.otherKeys.map((key) => ({ key })),
        url: lookup.url,
        portalVisible: lookup.portalVisible,
        environmentUrls: lookup.environmentUrls.map(({ environment, url }) => ({
          environment,
          url
        }))
      }
    : {
        kind: 'fetch',
        label: '',
        metadataKey: '',
        otherKeys: [],
        url: '',
        portalVisible: false,
        environmentUrls: []
      };
}

// A save that adds a fetch URL needing endpoint setup leaves this open on it.
export default function LookupModal({
  teamSlug,
  projectSlug,
  lookup,
  metadataKeys,
  environments,
  onSaved,
  onClose
}: {
  teamSlug: string;
  projectSlug: string;
  // Null to create one.
  lookup: Lookup | null;
  metadataKeys: string[];
  environments: string[];
  onSaved: (lookup: Lookup) => void;
  onClose: () => void;
}) {
  const { getToken } = useAuth();
  const [saved, setSaved] = useState<Lookup | null>(lookup);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    control,
    reset,
    trigger,
    getValues,
    formState: { errors, isSubmitting, isDirty }
  } = useForm<FormValues>({
    mode: 'onChange',
    defaultValues: formValues(lookup)
  });
  const environmentUrls = useFieldArray({ control, name: 'environmentUrls' });
  const otherKeys = useFieldArray({ control, name: 'otherKeys' });
  const otherKeyRows = useWatch({ control, name: 'otherKeys' });
  const mainKey = useWatch({ control, name: 'metadataKey' });
  const kind = useWatch({ control, name: 'kind' });
  const rows = useWatch({ control, name: 'environmentUrls' });

  // Environments are validated against each other, so revalidate all on change.
  const environmentField = (i: number) =>
    `environmentUrls.${i}.environment` as const;
  const removeEnvironment = (i: number) => {
    environmentUrls.remove(i);
    void trigger(
      getValues('environmentUrls').flatMap((u, j) =>
        u.environment ? [environmentField(j)] : []
      )
    );
  };

  const otherKeyField = (i: number) => `otherKeys.${i}.key` as const;
  const removeOtherKey = (i: number) => {
    otherKeys.remove(i);
    void trigger(
      getValues('otherKeys').flatMap((k, j) =>
        k.key ? [otherKeyField(j)] : []
      )
    );
  };

  const onSubmit = handleSubmit(async (input) => {
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const values: LookupInput = {
        ...input,
        label: input.label.trim(),
        otherKeys: input.otherKeys.map((k) => k.key),
        url: input.url.trim(),
        environmentUrls: input.environmentUrls.map((u) => ({
          environment: u.environment,
          url: u.url.trim()
        }))
      };
      const result = saved
        ? await updateLookup(token, teamSlug, projectSlug, saved.id, values)
        : await createLookup(token, teamSlug, projectSlug, values);
      onSaved(result);
      // Stays open while a new audience needs an endpoint set up.
      const toSetUp =
        saved?.kind !== 'fetch' ||
        result.environmentUrls.some(
          (u) => !saved.environmentUrls.some((s) => s.id === u.id)
        );
      if (result.kind === 'fetch' && toSetUp) {
        setSaved(result);
        setNotice(
          saved
            ? 'Saved. Set up the new endpoint with the details below, then send a test.'
            : 'Created. Set up your endpoint with the details below, then send a test.'
        );
        reset(formValues(result));
        return;
      }
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status < 500
          ? err.message
          : "Couldn't save the lookup. Try again."
      );
    }
  });

  const savedFetch = saved?.kind === 'fetch' ? saved : null;

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={saved ? 'Edit lookup' : 'New lookup'}
      description={notice ?? undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {notice && !isDirty ? 'Done' : 'Cancel'}
          </Button>
          <Button
            variant="primary"
            loading={isSubmitting}
            disabled={!!saved && !isDirty}
            onClick={onSubmit}
          >
            {saved ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium text-text-secondary">
            What it does
          </legend>
          <Radio value="fetch" {...register('kind')}>
            Fetch the record
          </Radio>
          <Radio value="link" {...register('kind')}>
            Open a link
          </Radio>
          <p className="text-xs text-text-muted">{KIND_HINTS[kind]}</p>
        </fieldset>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <FormField
              id="lookup-key"
              label="Metadata key"
              list="lookup-keys"
              placeholder="e.g. Customer ID"
              error={errors.metadataKey?.message}
              {...register('metadataKey', {
                deps: otherKeyRows.map((_, j) => otherKeyField(j)),
                required: 'Choose a metadata key',
                maxLength: { value: 64, message: 'At most 64 characters' }
              })}
            />
            <datalist id="lookup-keys">
              {metadataKeys.map((key) => (
                <option key={key} value={key} />
              ))}
            </datalist>
          </div>
          <FormField
            id="lookup-label"
            label="Button label"
            placeholder="e.g. View customer"
            error={errors.label?.message}
            {...register('label', {
              validate: (v) => v.trim().length > 0 || 'Enter a label',
              maxLength: { value: 40, message: 'At most 40 characters' }
            })}
          />
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium text-text-secondary">
            Also send
          </legend>
          <p className="text-xs text-text-muted">
            {otherKeys.fields.length > 0
              ? `Sent with ${mainKey || 'the value'}, so your system can check the record goes with them. The button only shows on traces with a value for each.`
              : 'Send the values of other metadata keys too, such as the customer an order is for, so your system can check the record goes with them.'}
          </p>
          {otherKeys.fields.map((field, i) => {
            const rowError = errors.otherKeys?.[i]?.key?.message;
            return (
              <div key={field.id} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Other key"
                    list="lookup-keys"
                    placeholder="e.g. Customer code"
                    autoComplete="off"
                    className={fieldClassName('md', 'min-w-0 flex-1')}
                    {...register(otherKeyField(i), {
                      deps: otherKeyRows.flatMap((_, j) =>
                        j === i ? [] : [otherKeyField(j)]
                      ),
                      validate: (value, all) =>
                        value.length === 0
                          ? 'Choose a metadata key'
                          : value === all.metadataKey ||
                              all.otherKeys.filter((k) => k.key === value)
                                .length > 1
                            ? `${value} is sent more than once`
                            : true,
                      maxLength: { value: 64, message: 'At most 64 characters' }
                    })}
                  />
                  <button
                    type="button"
                    aria-label={`Stop sending ${otherKeyRows[i]?.key || 'this key'}`}
                    title="Remove"
                    onClick={() => removeOtherKey(i)}
                    className={iconButtonClassName('secondary', '', 'md')}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {rowError && <ErrorMessage message={rowError} />}
              </div>
            );
          })}
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={otherKeys.fields.length >= MAX_OTHER_KEYS}
              onClick={() => otherKeys.append({ key: '' })}
            >
              <Plus size={14} /> Add a key
            </Button>
          </div>
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <FormField
            id="lookup-url"
            label={kind === 'fetch' ? 'Endpoint' : 'URL'}
            placeholder={URL_PLACEHOLDERS[kind]}
            error={errors.url?.message}
            {...register('url', {
              validate: (v) => v.trim().length > 0 || 'Enter a URL',
              maxLength: { value: 2048, message: 'At most 2048 characters' }
            })}
          />
          <p className="text-xs text-text-muted">
            {otherKeys.fields.length > 0
              ? URL_HINTS_WITH_KEYS[kind]
              : URL_HINTS[kind]}
          </p>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium text-text-secondary">
            {kind === 'fetch' ? 'Endpoints' : 'URLs'} by environment
          </legend>
          <p className="text-xs text-text-muted">
            {environmentUrls.fields.length > 0
              ? `Traces from these environments use their own ${URL_NOUNS[kind]}. Traces from any other use the one above.`
              : `Use a different ${URL_NOUNS[kind]} for traces from an environment, such as Staging.`}
          </p>
          {environmentUrls.fields.map((field, i) => {
            const rowErrors = errors.environmentUrls?.[i];
            const rowError =
              rowErrors?.environment?.message ?? rowErrors?.url?.message;
            return (
              <div key={field.id} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <input
                    aria-label="Environment"
                    list="lookup-environments"
                    placeholder="e.g. Staging"
                    autoComplete="off"
                    className={fieldClassName('md', 'w-36 shrink-0')}
                    {...register(environmentField(i), {
                      deps: rows.flatMap((_, j) =>
                        j === i ? [] : [environmentField(j)]
                      ),
                      validate: (value, all) =>
                        value.length === 0
                          ? 'Enter an environment'
                          : all.environmentUrls.filter(
                                (u) => u.environment === value
                              ).length > 1
                            ? `There's more than one URL for ${value}`
                            : true,
                      maxLength: {
                        value: 256,
                        message: 'At most 256 characters'
                      }
                    })}
                  />
                  <input
                    aria-label={`URL for ${rows[i]?.environment || 'this environment'}`}
                    placeholder={URL_PLACEHOLDERS[kind]}
                    autoComplete="off"
                    className={fieldClassName('md', 'min-w-0 flex-1')}
                    {...register(`environmentUrls.${i}.url`, {
                      validate: (v) => v.trim().length > 0 || 'Enter a URL',
                      maxLength: {
                        value: 2048,
                        message: 'At most 2048 characters'
                      }
                    })}
                  />
                  <button
                    type="button"
                    aria-label="Remove environment"
                    title="Remove"
                    onClick={() => removeEnvironment(i)}
                    className={iconButtonClassName('secondary', '', 'md')}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {rowError && <ErrorMessage message={rowError} />}
              </div>
            );
          })}
          <datalist id="lookup-environments">
            {environments
              .filter((name) => !rows.some((u) => u.environment === name))
              .map((name) => (
                <option key={name} value={name} />
              ))}
          </datalist>
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={environmentUrls.fields.length >= MAX_ENVIRONMENT_URLS}
              onClick={() =>
                environmentUrls.append({ environment: '', url: '' })
              }
            >
              <Plus size={14} /> Add an environment
            </Button>
          </div>
        </fieldset>

        <label className="flex items-center gap-2 text-sm text-text-primary">
          <input type="checkbox" {...register('portalVisible')} />
          Show to portal members
        </label>

        {error && <ErrorMessage message={error} variant="banner" />}

        {savedFetch && (
          <div className="border-t border-border pt-5">
            <LookupSetup
              teamSlug={teamSlug}
              projectSlug={projectSlug}
              lookup={savedFetch}
            />
          </div>
        )}
      </form>
    </Modal>
  );
}
