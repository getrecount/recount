import { useForm } from 'react-hook-form';
import { useAuth } from '@/auth';
import Modal from './Modal';
import Button from './Button';
import FormField from './FormField';
import SelectField from './SelectField';
import ErrorMessage from './ErrorMessage';
import { createProject } from '@/api/projects';
import { ApiError } from '@/api/client';
import { useTeam } from '@/contexts/TeamContext';
import type { Project } from '@/types/project';

const TIMEZONES = Intl.supportedValuesOf('timeZone');

function detectTimezone(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return TIMEZONES.includes(tz) ? tz : 'Australia/Sydney';
}

type Fields = { name: string; timezone: string };

export default function CreateProjectModal({
  open,
  onClose,
  onCreated
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (project: Project) => void;
}) {
  const { activeTeam } = useTeam();
  const { getToken } = useAuth();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting, isValid }
  } = useForm<Fields>({
    mode: 'onChange',
    defaultValues: { timezone: detectTimezone() }
  });

  const onSubmit = async ({ name, timezone }: Fields) => {
    try {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      const project = await createProject(
        token,
        activeTeam!.slug,
        name,
        timezone
      );
      reset();
      onCreated(project);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : 'Something went wrong. Please try again.';
      setError('root', { message });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create a project"
      description="Projects group your traces."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="create-project-form"
            loading={isSubmitting}
            disabled={!isValid}
          >
            Create project
          </Button>
        </>
      }
    >
      <form
        id="create-project-form"
        onSubmit={handleSubmit(onSubmit)}
        className="flex flex-col gap-4"
      >
        <FormField
          id="project-name"
          label="Project name"
          placeholder="My project"
          error={errors.name?.message}
          {...register('name', {
            required: 'Project name is required',
            minLength: {
              value: 3,
              message: 'Project name must be at least 3 characters'
            },
            maxLength: {
              value: 25,
              message: 'Project name must be at most 25 characters'
            },
            pattern: {
              value: /^[a-zA-Z0-9 ]+$/,
              message:
                'Project name can only contain letters, numbers and spaces'
            }
          })}
        />
        <div className="flex flex-col gap-1.5">
          <SelectField
            id="project-timezone"
            label="Report timezone"
            error={errors.timezone?.message}
            {...register('timezone', { required: true })}
          >
            {TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </SelectField>
          <p className="text-xs text-text-muted">
            Daily summaries and alarm dates are bucketed by this timezone&apos;s
            calendar day. You can change this later in project settings.
          </p>
        </div>
        {errors.root && (
          <ErrorMessage message={errors.root.message!} variant="banner" />
        )}
      </form>
    </Modal>
  );
}
