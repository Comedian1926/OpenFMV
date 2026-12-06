const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256];
const TRANSPARENT_BACKGROUND = { r: 0, g: 0, b: 0, alpha: 0 };

const createWindowsIcon = async (sourceLogo, targetIco) => {
  const images = await Promise.all(
    ICON_SIZES.map((size) =>
      sharp(sourceLogo)
        .resize(size, size, { fit: 'contain', background: TRANSPARENT_BACKGROUND })
        .png()
        .toBuffer()
    )
  );

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  let imageOffset = header.length + (images.length * 16);
  const entries = images.map((image, index) => {
    const size = ICON_SIZES[index];
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size === 256 ? 0 : size, 0);
    entry.writeUInt8(size === 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.length, 8);
    entry.writeUInt32LE(imageOffset, 12);
    imageOffset += image.length;
    return entry;
  });

  fs.mkdirSync(path.dirname(targetIco), { recursive: true });
  fs.writeFileSync(targetIco, Buffer.concat([header, ...entries, ...images]));
};

const prepareIcons = async ({ rootDir = path.join(__dirname, '..') } = {}) => {
  const publicDir = path.join(rootDir, 'public');
  const svgLogo = path.join(publicDir, 'logo.svg');
  const pngLogo = path.join(publicDir, 'logo.png');
  const sourceLogo = fs.existsSync(svgLogo) ? svgLogo : pngLogo;

  if (!fs.existsSync(sourceLogo)) {
    throw new Error(`Missing source logo: expected ${svgLogo} or ${pngLogo}`);
  }

  const buildIconsDir = path.join(rootDir, 'build', 'icons');
  const iconPngPath = path.join(buildIconsDir, 'icon.png');
  const iconIcoPath = path.join(buildIconsDir, 'icon.ico');
  const publicLogoIcoPath = path.join(publicDir, 'logo.ico');

  fs.mkdirSync(buildIconsDir, { recursive: true });
  await sharp(sourceLogo)
    .resize(512, 512, { fit: 'contain', background: TRANSPARENT_BACKGROUND })
    .png()
    .toFile(iconPngPath);
  await createWindowsIcon(sourceLogo, iconIcoPath);
  fs.copyFileSync(iconIcoPath, publicLogoIcoPath);

  if (!fs.existsSync(pngLogo) && sourceLogo === svgLogo) {
    await sharp(svgLogo)
      .resize(1024, 1024, { fit: 'contain', background: TRANSPARENT_BACKGROUND })
      .png()
      .toFile(pngLogo);
  }

  return {
    sourceLogo,
    iconPngPath,
    iconIcoPath,
    publicLogoIcoPath,
  };
};

module.exports = {
  ICON_SIZES,
  createWindowsIcon,
  prepareIcons,
};

if (require.main === module) {
  prepareIcons().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
