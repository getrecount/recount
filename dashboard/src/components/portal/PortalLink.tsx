import { Link } from '@tanstack/react-router';

// Portal routes live on a separate route tree, so their `to` strings don't
// type-check against the app router Link is registered with.
const PortalLink = Link as unknown as (props: {
  to: string;
  className?: string;
  'aria-label'?: string;
  activeProps?: { className?: string };
  activeOptions?: { exact?: boolean };
  search?: Record<string, unknown>;
  onClick?: () => void;
  children?: React.ReactNode;
}) => React.ReactElement;

export default PortalLink;
