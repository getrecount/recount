// Matches the dashboard's light theme. Inline styles only: email clients drop
// most stylesheets.

export const colors = {
  base: '#f5f5f7',
  surface: '#ffffff',
  muted: '#f0f0f2',
  border: '#e4e4e9',
  textPrimary: '#1a1a1a',
  textSecondary: '#48484f',
  textMuted: '#6e6e7a',
  buttonBg: '#1a1a1a',
  buttonText: '#ffffff',
  danger: '#b91c1c',
  dangerMuted: '#fee2e2',
  warning: '#b45309',
  warningMuted: '#fef3c7',
  info: '#1d4ed8',
  infoMuted: '#dbeafe'
};

const fontFamily =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const body: React.CSSProperties = {
  backgroundColor: colors.base,
  fontFamily,
  margin: 0,
  padding: '48px 16px'
};

export const container: React.CSSProperties = {
  maxWidth: '520px',
  margin: '0 auto'
};

export const logoSection: React.CSSProperties = { padding: '0 4px 20px' };

export const card: React.CSSProperties = {
  backgroundColor: colors.surface,
  borderRadius: '8px',
  border: `1px solid ${colors.border}`,
  padding: '32px'
};

export const eyebrow: React.CSSProperties = {
  fontSize: '11px',
  fontWeight: '500',
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: colors.textMuted,
  margin: '0 0 8px'
};

export const h1: React.CSSProperties = {
  fontSize: '20px',
  lineHeight: '28px',
  fontWeight: '600',
  letterSpacing: '-0.01em',
  color: colors.textPrimary,
  margin: '0 0 8px'
};

export const paragraph: React.CSSProperties = {
  fontSize: '14px',
  lineHeight: '22px',
  color: colors.textSecondary,
  margin: '0 0 24px'
};

export const code: React.CSSProperties = {
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  fontSize: '32px',
  lineHeight: '40px',
  fontWeight: '600',
  letterSpacing: '0.2em',
  color: colors.textPrimary,
  backgroundColor: colors.muted,
  borderRadius: '8px',
  padding: '16px 0',
  textAlign: 'center',
  margin: 0
};

export const strong: React.CSSProperties = {
  color: colors.textPrimary,
  fontWeight: '500'
};

export const button: React.CSSProperties = {
  backgroundColor: colors.buttonBg,
  borderRadius: '9999px',
  color: colors.buttonText,
  fontSize: '14px',
  fontWeight: '500',
  padding: '10px 20px',
  textDecoration: 'none',
  display: 'inline-block'
};

export const footer: React.CSSProperties = {
  fontSize: '12px',
  lineHeight: '18px',
  color: colors.textMuted,
  margin: 0,
  padding: '20px 4px 0',
  textAlign: 'center'
};

export const company: React.CSSProperties = {
  ...footer,
  padding: '16px 4px 0'
};

export const companyLink: React.CSSProperties = {
  color: colors.textMuted,
  textDecoration: 'underline'
};
