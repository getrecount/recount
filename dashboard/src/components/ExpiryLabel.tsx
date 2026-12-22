import Badge from '@/components/Badge';
import { formatExpiry, isExpiringSoon } from '@/utils/format';

// A warning badge within a day of expiry; plain text before then, or nothing with `soonOnly`.
export default function ExpiryLabel({
  date,
  soonOnly = false,
  className
}: {
  date: string;
  soonOnly?: boolean;
  className?: string;
}) {
  if (isExpiringSoon(date)) {
    return (
      <Badge
        label={formatExpiry(date)}
        variant="warning"
        className="whitespace-nowrap"
      />
    );
  }
  return soonOnly ? null : (
    <span className={className}>{formatExpiry(date)}</span>
  );
}
