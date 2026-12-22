import { useForm } from 'react-hook-form';
import { useAuth } from '@/auth';
import Modal from './Modal';
import Button from './Button';
import FormField from './FormField';
import ErrorMessage from './ErrorMessage';
import { createTeam } from '@/api/teams';
import { ApiError } from '@/api/client';
import type { Team } from '@/types/team';

type Fields = { name: string };

export default function CreateTeamModal({
  open,
  onClose,
  onCreated
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (team: Team) => void;
}) {
  const { getToken } = useAuth();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting, isValid }
  } = useForm<Fields>({ mode: 'onChange' });

  const onSubmit = async ({ name }: Fields) => {
    try {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      const team = await createTeam(token, name);
      reset();
      onCreated(team);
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
      title="Create a team"
      description="Teams let you organise projects in Recount."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="create-team-form"
            loading={isSubmitting}
            disabled={!isValid}
          >
            Create team
          </Button>
        </>
      }
    >
      <form
        id="create-team-form"
        onSubmit={handleSubmit(onSubmit)}
        className="flex flex-col gap-4"
      >
        <FormField
          id="team-name"
          label="Team name"
          placeholder="Example"
          error={errors.name?.message}
          {...register('name', {
            required: 'Team name is required',
            minLength: {
              value: 3,
              message: 'Team name must be at least 3 characters'
            },
            maxLength: {
              value: 25,
              message: 'Team name must be at most 25 characters'
            },
            pattern: {
              value: /^[a-zA-Z0-9 ]+$/,
              message: 'Team name can only contain letters, numbers and spaces'
            }
          })}
        />
        {errors.root && (
          <ErrorMessage message={errors.root.message!} variant="banner" />
        )}
      </form>
    </Modal>
  );
}
