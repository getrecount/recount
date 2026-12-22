import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { pluginMigrationFolders } from './migrate';

describe('pluginMigrationFolders', () => {
  it('finds none without a plugins folder', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-'));
    expect(pluginMigrationFolders(root)).toEqual([]);
  });

  it("gives each plugin's folder, named for its schema, in name order", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-'));
    const plugins = path.join(root, 'plugins');
    fs.mkdirSync(path.join(plugins, 'search'), { recursive: true });
    fs.mkdirSync(path.join(plugins, 'audit'));
    fs.writeFileSync(path.join(plugins, 'README.md'), '');
    expect(pluginMigrationFolders(root)).toEqual([
      { schema: 'audit', folder: path.join(plugins, 'audit') },
      { schema: 'search', folder: path.join(plugins, 'search') }
    ]);
  });
});
