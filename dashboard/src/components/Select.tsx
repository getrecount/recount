import { ChevronDown } from 'lucide-react';

import { fieldClassName, type FieldSize } from './fieldStyles';

// Replaces the native arrow with our chevron so it matches text inputs.
// SelectField adds a label.
export default function Select({
  size = 'md',
  className = '',
  children,
  ...props
}: {
  size?: FieldSize;
  className?: string;
  children: React.ReactNode;
} & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'>) {
  return (
    <div className={`relative inline-block ${className}`}>
      <select
        {...props}
        className={fieldClassName(
          size,
          'w-full cursor-pointer appearance-none pr-8'
        )}
      >
        {children}
      </select>
      <ChevronDown
        size={14}
        className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted"
      />
    </div>
  );
}
