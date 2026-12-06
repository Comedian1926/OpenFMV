const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const resedit = require('resedit');
const { prepareIcons } = require('./prepare-icons');

const root = path.join(__dirname, '..');
const appName = 'OpenFMV';
const standaloneDir = path.join(root, '.next', 'standalone');
const buildIconsDir = path.join(root, 'build', 'icons');

const runCommand = (command, args) => {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32' && /\.cmd$/i.test(command),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with status ${result.status}`);
  }
};

const syncStandaloneLogos = () => {
  const standalonePublicDir = path.join(standaloneDir, 'public');
  if (!fs.existsSync(standalonePublicDir)) return;
  for (const fileName of ['logo.svg', 'logo.png', 'logo.ico']) {
    const sourcePath = path.join(root, 'public', fileName);
    if (fs.existsSync(sourcePath)) {
      fs.copyFileSync(sourcePath, path.join(standalonePublicDir, fileName));
    }
  }
};

const pruneStandaloneOutput = () => {
  for (const entry of ['dist', 'reference']) {
    fs.rmSync(path.join(standaloneDir, entry), { recursive: true, force: true });
  }
};

const extract256IconFrameFromIco = (icoPath) => {
  const iconFile = resedit.Data.IconFile.from(fs.readFileSync(icoPath));
  const entry = iconFile.icons.find((icon) => icon.width === 0 || icon.width === 256);
  if (!entry) {
    throw new Error(`Missing 256x256 icon frame in ${icoPath}`);
  }
  const rawBytes = entry.data && entry.data.bin ? entry.data.bin : entry.data;
  return Buffer.from(rawBytes);
};

const extract256IconFrameFromExe = (exePath) => {
  const executable = resedit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const resource = resedit.NtExecutableResource.from(executable);
  const groups = resedit.Resource.IconGroupEntry.fromEntries(resource.entries);
  for (const group of groups) {
    const target = group.icons.find((icon) => icon.width === 0 || icon.width === 256);
    if (!target) continue;
    const iconEntry = resource.entries.find((entry) => entry.type === 3 && entry.id === target.iconID);
    if (iconEntry) {
      return Buffer.from(iconEntry.bin);
    }
  }
  throw new Error(`Missing 256x256 embedded icon resource in ${exePath}`);
};

const verifyPackagedStandalone = () => {
  const unpackedDir = path.join(root, 'dist', 'win-unpacked');
  const unpackedStandaloneDir = path.join(unpackedDir, 'resources', 'app', '.next', 'standalone');
  const requiredFiles = [
    path.join(unpackedStandaloneDir, 'server.js'),
    path.join(unpackedStandaloneDir, 'node_modules', 'next', 'package.json'),
  ];
  for (const target of requiredFiles) {
    if (!fs.existsSync(target)) {
      throw new Error(`Packaged standalone runtime is incomplete: missing ${target}`);
    }
  }

  for (const fileName of ['logo.svg', 'logo.png', 'logo.ico']) {
    const sourcePath = path.join(root, 'public', fileName);
    const packagedPath = path.join(unpackedStandaloneDir, 'public', fileName);
    if (!fs.existsSync(packagedPath)) {
      throw new Error(`Packaged standalone public asset is missing: ${packagedPath}`);
    }
    const sourceSize = fs.statSync(sourcePath).size;
    const packagedSize = fs.statSync(packagedPath).size;
    if (sourceSize !== packagedSize) {
      throw new Error(`Packaged standalone asset size mismatch for ${fileName}: expected ${sourceSize}, got ${packagedSize}`);
    }
  }

  const expected256Frame = extract256IconFrameFromIco(path.join(buildIconsDir, 'icon.ico'));
  const packagedExePath = path.join(unpackedDir, `${appName}.exe`);
  const embedded256Frame = extract256IconFrameFromExe(packagedExePath);
  if (!expected256Frame.equals(embedded256Frame)) {
    throw new Error(`Embedded icon in ${packagedExePath} does not match build/icons/icon.ico`);
  }
};

const main = async () => {
  if (!fs.existsSync(path.join(standaloneDir, 'server.js'))) {
    throw new Error('Missing .next/standalone/server.js. Run npm run build first.');
  }

  await prepareIcons({ rootDir: root });
  syncStandaloneLogos();
  pruneStandaloneOutput();

  const publishMode = process.env.OPENFMV_PUBLISH || 'never';
  const builderCli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
  const builderArgs = [builderCli, '--win', 'nsis', '--x64', '--publish', publishMode];
  runCommand(process.execPath, builderArgs.concat(process.argv.slice(2)));
  verifyPackagedStandalone();
  console.log(`Packaged ${appName} desktop release with electron-builder.`);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
