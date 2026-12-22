import { useState } from 'react';
import { Copy, Check } from 'lucide-react';

type CopyButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  text: string;
  size?: number;
};

export default function CopyButton({
  text,
  size = 14,
  className,
  onClick,
  ...props
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const copy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    onClick?.(e);
  };

  return (
    <button
      onClick={copy}
      className={
        className ??
        'ml-2 text-text-muted transition-colors hover:text-text-primary'
      }
      {...props}
    >
      {copied ? <Check size={size} /> : <Copy size={size} />}
    </button>
  );
}
