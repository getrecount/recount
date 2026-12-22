import Dropdown from '@/components/Dropdown';
import MenuItem from '@/components/MenuItem';

// '' means all. Renders nothing when the project has only the unnamed environment.
export default function EnvironmentPicker({
  environments,
  value,
  onChange,
  align,
  includeAll = true
}: {
  environments: string[];
  value: string;
  onChange: (environment: string) => void;
  align?: 'left' | 'right';
  includeAll?: boolean;
}) {
  if (environments.length === 0) {
    return null;
  }
  const options = includeAll ? ['', ...environments] : environments;
  return (
    <Dropdown
      align={align}
      label={
        <span className="text-text-secondary">
          Environment{' '}
          <span className="font-medium text-text-primary">
            {value || 'All'}
          </span>
        </span>
      }
    >
      {(close) =>
        options.map((env) => (
          <MenuItem
            key={env || 'all'}
            selected={value === env}
            onClick={() => {
              onChange(env);
              close();
            }}
          >
            {env || 'All'}
          </MenuItem>
        ))
      }
    </Dropdown>
  );
}
