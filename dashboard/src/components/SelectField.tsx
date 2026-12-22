import ErrorMessage from './ErrorMessage';
import Select from './Select';

export default function SelectField({
  id,
  label,
  error,
  children,
  ...selectProps
}: {
  id: string;
  label: string;
  error?: string;
  children: React.ReactNode;
} & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'>) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text-secondary">
        {label}
      </label>
      <Select id={id} className="w-full" {...selectProps}>
        {children}
      </Select>
      {error && <ErrorMessage message={error} />}
    </div>
  );
}
