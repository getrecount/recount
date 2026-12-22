// Drawn in index.css, as checkboxes are. Group in a fieldset sharing one `name`.
export default function Radio({
  children,
  className = '',
  ...props
}: {
  children: React.ReactNode;
  className?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'children'>) {
  return (
    <label
      className={`flex w-fit cursor-pointer items-center gap-2 text-sm text-text-primary has-[:disabled]:cursor-not-allowed has-[:disabled]:text-text-muted ${className}`}
    >
      <input type="radio" {...props} />
      {children}
    </label>
  );
}
