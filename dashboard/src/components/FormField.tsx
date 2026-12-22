import ErrorMessage from './ErrorMessage';
import { fieldClassName } from './fieldStyles';

export default function FormField({
  id,
  label,
  error,
  ...inputProps
}: {
  id: string;
  label: string;
  error?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text-secondary">
        {label}
      </label>
      <input
        id={id}
        type="text"
        autoComplete="off"
        {...inputProps}
        className={fieldClassName()}
      />
      {error && <ErrorMessage message={error} />}
    </div>
  );
}

// A non-editable value (a slug) laid out like a FormField.
export function ReadOnlyField({
  label,
  value,
  hint
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium text-text-secondary">{label}</p>
      <p className="py-2 font-mono text-[13px] text-text-primary">{value}</p>
      {hint && <p className="text-xs text-text-muted">{hint}</p>}
    </div>
  );
}
