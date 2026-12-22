import { useState } from 'react';

import Button from './Button';
import FormField from './FormField';
import Modal from './Modal';
import { ApiError } from '@/api/client';

type Props = {
  title: string;
  description: React.ReactNode;
  confirmText: string;
  actionLabel?: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
};

export default function DeleteModal({
  title,
  description,
  confirmText,
  actionLabel = 'Delete',
  onConfirm,
  onClose
}: Props) {
  const [confirm, setConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleConfirm() {
    setDeleting(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Something went wrong. Please try again.'
      );
      setDeleting(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={handleConfirm}
            disabled={confirm !== confirmText || deleting}
            loading={deleting}
          >
            {actionLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormField
          id="delete-confirm"
          label={`Type "${confirmText}" to confirm`}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder={confirmText}
        />
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  );
}
