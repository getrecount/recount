import { useMemo } from 'react';
import { Highlight } from 'prism-react-renderer';
import CopyButton from './CopyButton';
import JsonView from './JsonView';
import Panel, { type PanelTone } from './Panel';
import { codeTheme } from '@/utils/codeTheme';

/** Parsed object ready for the tree view, or null to fall back to Prism. */
function parseJsonObject(code: string): object | null {
  try {
    const value: unknown = JSON.parse(code);
    return value !== null && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

export default function CodeBlock({
  code,
  language,
  label,
  tone,
  footer
}: {
  code: string;
  language: string;
  label?: string;
  tone?: PanelTone;
  footer?: React.ReactNode;
}) {
  // A fresh value identity would defeat JsonView's memos.
  const json = useMemo(
    () => (language === 'json' ? parseJsonObject(code) : null),
    [code, language]
  );

  if (json !== null) {
    return (
      <JsonView
        value={json}
        code={code}
        label={label ?? language}
        tone={tone}
        meta={label ? language : undefined}
        footer={footer}
      />
    );
  }

  return (
    <Highlight theme={codeTheme} code={code} language={language}>
      {({ style, tokens, getLineProps, getTokenProps }) => (
        <Panel
          label={label ?? language}
          tone={tone}
          meta={label ? language : undefined}
          actions={<CopyButton text={code} size={13} />}
          bodyClassName=""
          footer={footer}
        >
          <pre
            style={{ ...style, backgroundColor: 'transparent' }}
            className="overflow-x-auto py-3 text-xs leading-[1.7]"
          >
            {tokens.map((line, i) => {
              const { className: lineClassName, ...lineProps } = getLineProps({
                line
              });
              return (
                <div
                  key={i}
                  className={`${lineClassName ?? ''} flex px-4 hover:bg-text-primary/[0.035]`}
                  {...lineProps}
                >
                  <span
                    className="mr-5 shrink-0 select-none text-right text-syntax-gutter"
                    style={{ width: `${String(tokens.length).length}ch` }}
                  >
                    {i + 1}
                  </span>
                  <span>
                    {line.map((token, j) => (
                      <span key={j} {...getTokenProps({ token })} />
                    ))}
                  </span>
                </div>
              );
            })}
          </pre>
        </Panel>
      )}
    </Highlight>
  );
}
