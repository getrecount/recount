import { loadEnv, searchForWorkspaceRoot, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { dirname, isAbsolute, resolve } from 'node:path';

const PLUGINS_MODULE = 'virtual:recount-plugins';

// RECOUNT_DASHBOARD_PLUGINS: comma-separated module paths (relative to this
// folder, or absolute) or package names.
function pluginModules(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) =>
      s.startsWith('.') || isAbsolute(s) ? resolve(__dirname, s) : s
    );
}

// Exposes the plugins' default exports as `virtual:recount-plugins`.
// Tailwind must be told to scan each plugin's folder too.
function recountPlugins(modules: string[]): Plugin {
  const resolved = '\0' + PLUGINS_MODULE;
  const sources = modules
    .filter((m) => isAbsolute(m))
    .map((m) => `@source ${JSON.stringify(dirname(m))};`)
    .join('\n');
  return {
    name: 'recount-plugins',
    enforce: 'pre',
    resolveId(id) {
      return id === PLUGINS_MODULE ? resolved : undefined;
    },
    load(id) {
      if (id !== resolved) {
        return undefined;
      }
      const imports = modules
        .map((m, i) => `import plugin${i} from ${JSON.stringify(m)};`)
        .join('\n');
      return `${imports}\nexport default [${modules.map((_, i) => `plugin${i}`).join(', ')}];\n`;
    },
    transform(code, id) {
      return sources && id.endsWith('/src/index.css')
        ? `${code}\n${sources}\n`
        : undefined;
    }
  };
}

// index.html's boot script runs before any module, so substitute
// __PORTAL_ROOT_DOMAIN__ at build time.
function portalRootDomain(domain: string): Plugin {
  return {
    name: 'recount-portal-root-domain',
    transformIndexHtml(html) {
      return html.replace('__PORTAL_ROOT_DOMAIN__', JSON.stringify(domain));
    }
  };
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = {
    ...loadEnv(mode, __dirname, ['RECOUNT_', 'VITE_']),
    ...process.env
  };
  // Tests always run without plugins.
  const modules = env.VITEST
    ? []
    : pluginModules(env.RECOUNT_DASHBOARD_PLUGINS);
  // Built in, with no default, so a build never routes portals to someone
  // else's domain.
  const portalDomain = env.VITE_PORTAL_ROOT_DOMAIN ?? '';
  if (command === 'build' && !portalDomain) {
    throw new Error(
      "Set VITE_PORTAL_ROOT_DOMAIN (the API's PORTAL_ROOT_DOMAIN) to build the dashboard"
    );
  }
  return {
    plugins: [
      recountPlugins(modules),
      portalRootDomain(portalDomain),
      react(),
      tailwindcss()
    ],
    server: {
      fs: {
        // Vite only serves files from this workspace. Plugins can be in one
        // around it, along with every installed package.
        allow: [
          __dirname,
          ...modules.filter((m) => isAbsolute(m)).map((m) => dirname(m))
        ].map((dir) => searchForWorkspaceRoot(dir))
      }
    },
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src')
      },
      // For plugins built from outside this folder.
      dedupe: [
        'react',
        'react-dom',
        '@tanstack/react-query',
        '@tanstack/react-router'
      ]
    },
    test: {
      environment: 'happy-dom',
      // Node's own localStorage, which is empty without a file, would hide
      // happy-dom's.
      execArgv: ['--no-experimental-webstorage'],
      // Built in for production; tests use a domain no one owns.
      env: { VITE_PORTAL_ROOT_DOMAIN: 'recount.example.org' },
      testTimeout: 20_000,
      // Never touch the network: no stylesheets (treated as loaded), and
      // clicked links go nowhere.
      environmentOptions: {
        happyDOM: {
          settings: {
            disableCSSFileLoading: true,
            handleDisabledFileLoadingAsSuccess: true,
            navigation: {
              disableMainFrameNavigation: true,
              disableChildFrameNavigation: true,
              disableChildPageNavigation: true
            }
          }
        }
      },
      setupFiles: ['./src/test/setup.ts'],
      globals: true,
      silent: 'passed-only'
    }
  };
});
