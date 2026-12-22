import { RECOUNT_URL } from '@/config';

export default function PoweredByRecount() {
  return (
    <a
      href={RECOUNT_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="transition-colors hover:text-text-primary"
    >
      Powered by Recount
    </a>
  );
}
