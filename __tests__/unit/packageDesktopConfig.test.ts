import fs from 'fs';
import path from 'path';

import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '../..');

describe('desktop packaging configuration', () => {
  it('copies both .next/standalone and .next/standalone/node_modules as extraResources', () => {
    const configPath = path.join(repoRoot, 'electron-builder.yml');
    const content = fs.readFileSync(configPath, 'utf8');

    expect(content).toMatch(/from:\s*\.next\/standalone\r?\n\s*to:\s*app\/\.next\/standalone/);
    expect(content).toMatch(
      /from:\s*\.next\/standalone\/node_modules\r?\n\s*to:\s*app\/\.next\/standalone\/node_modules/
    );
  });
});
