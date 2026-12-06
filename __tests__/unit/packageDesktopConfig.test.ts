import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';

import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const resedit = require('resedit');
const { ICON_SIZES, prepareIcons } = require('../../scripts/prepare-icons');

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

  it('configures unified Windows icons, installer icons, shortcut refresh, and unpacked logos', () => {
    const configPath = path.join(repoRoot, 'electron-builder.yml');
    const content = fs.readFileSync(configPath, 'utf8');

    expect(content).toMatch(/icon:\s*build\/icons\/icon\.ico/);
    expect(content).toMatch(/installerIcon:\s*build\/icons\/icon\.ico/);
    expect(content).toMatch(/installerHeaderIcon:\s*build\/icons\/icon\.ico/);
    expect(content).toMatch(/createDesktopShortcut:\s*always/);
    expect(content).toMatch(/asarUnpack:\r?\n[\s\S]*-\s*public\/logo\.ico[\s\S]*-\s*public\/logo\.png/);
    expect(content).not.toMatch(/uninstallerIcon:/);
  });

  it('generates multi-size icon.ico and public/logo.ico from public/logo.svg', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openfmv-icons-'));
    try {
      const tempPublic = path.join(tempRoot, 'public');
      fs.mkdirSync(tempPublic, { recursive: true });
      fs.copyFileSync(path.join(repoRoot, 'public', 'logo.svg'), path.join(tempPublic, 'logo.svg'));
      fs.copyFileSync(path.join(repoRoot, 'public', 'logo.png'), path.join(tempPublic, 'logo.png'));

      const result = await prepareIcons({ rootDir: tempRoot });
      const buildIco = fs.readFileSync(result.iconIcoPath);
      const publicIco = fs.readFileSync(result.publicLogoIcoPath);

      expect(publicIco.equals(buildIco)).toBe(true);
      expect(fs.existsSync(result.iconPngPath)).toBe(true);

      const parsed = resedit.Data.IconFile.from(buildIco);
      const sizes = parsed.icons.map((icon: { width: number }) => (icon.width === 0 ? 256 : icon.width));
      expect(sizes).toEqual(ICON_SIZES);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
