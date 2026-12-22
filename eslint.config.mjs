import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import { defineConfig } from 'eslint/config';

export default defineConfig([
  {
    ignores: ['**/dist/**', '**/node_modules/**']
  },
  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts,tsx}'],
    plugins: { js },
    extends: ['js/recommended']
  },
  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts,tsx}'],
    languageOptions: { globals: globals.node }
  },
  tseslint.configs.recommended,
  {
    rules: {
      semi: ['error', 'always'],
      curly: 'error',
      'comma-dangle': ['error', 'never'],
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
      ]
    }
  },
  // Plugins use Recount, never the other way round, so it runs without any.
  {
    files: [
      '{api,calc,dashboard,db,platform,reports}/**/*.{js,mjs,cjs,ts,mts,cts,tsx}'
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(\\.\\./)+plugins(/|$)',
              message:
                "Recount can't import a plugin: add a hook instead (api/src/plugins/types.ts)."
            }
          ]
        }
      ]
    }
  },
  {
    files: ['dashboard/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh
    },
    languageOptions: { globals: globals.browser },
    rules: {
      ...reactHooks.configs['recommended'].rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true }
      ]
    }
  }
]);
