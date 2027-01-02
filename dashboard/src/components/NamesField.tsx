import { useState } from 'react';
import { X } from 'lucide-react';

import { fieldClassName } from './fieldStyles';

// A list of names, suggested but not limited to ones seen so far.
export default function NamesField({
  id,
  label,
  placeholder,
  names,
  suggestions,
  onChange
}: {
  id: string;
  label: string;
  // Says what an empty list means.
  placeholder: string;
  names: string[];
  suggestions: string[];
  onChange: (names: string[]) => void;
}) {
  const [text, setText] = useState('');
  const add = () => {
    if (text && !names.includes(text)) {
      onChange([...names, text]);
    }
    setText('');
  };
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text-secondary">
        {label}
      </label>
      <input
        id={id}
        list={`${id}-suggestions`}
        autoComplete="off"
        placeholder={names.length > 0 ? 'Add another' : placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        // So a name typed just before saving isn't lost.
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
        className={fieldClassName()}
      />
      <datalist id={`${id}-suggestions`}>
        {suggestions
          .filter((name) => !names.includes(name))
          .map((name) => (
            <option key={name} value={name} />
          ))}
      </datalist>
      {names.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {names.map((name) => (
            <li
              key={name}
              className="flex items-center gap-1 rounded-control bg-bg-elevated py-0.5 pl-2 pr-1 text-sm text-text-primary"
            >
              {name}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => onChange(names.filter((n) => n !== name))}
                className="rounded-control p-0.5 text-text-muted hover:text-text-primary"
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
