export default function ErrorMessage({
  message,
  variant = 'inline'
}: {
  message: string;
  variant?: 'inline' | 'banner';
}) {
  if (variant === 'banner') {
    return (
      <p className="mt-4 rounded-control bg-danger-muted px-3 py-2 text-sm text-danger">
        {message}
      </p>
    );
  }

  return <p className="text-xs text-danger">{message}</p>;
}
