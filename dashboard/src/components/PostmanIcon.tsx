import { siPostman } from 'simple-icons/icons';

export function PostmanIcon({ size = 12 }: { size?: number }) {
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      aria-label="Postman"
    >
      <path d={siPostman.path} />
    </svg>
  );
}
