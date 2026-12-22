import Panel from '@/components/Panel';

export default function IOBlock({
  type,
  showLabel = false,
  children
}: {
  type: 'input' | 'output';
  showLabel?: boolean;
  children: React.ReactNode;
}) {
  if (!showLabel) {
    return <div>{children}</div>;
  }
  return (
    <Panel
      label={type === 'input' ? 'in' : 'out'}
      tone={type === 'output' ? 'success' : 'info'}
      bodyClassName="p-2"
    >
      {children}
    </Panel>
  );
}
