// The plugins the dashboard was built with (vite.config.ts).
declare module 'virtual:recount-plugins' {
  import type { DashboardPlugin } from './types';

  const plugins: DashboardPlugin[];
  export default plugins;
}
