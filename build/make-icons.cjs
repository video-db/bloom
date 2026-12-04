// Draws every Record.md icon from build/mark.cjs. Run on a Mac when the mark changes:
//   RECORD_MD_PLAYWRIGHT_MODULE=/path/to/node_modules/playwright node build/make-icons.cjs
// It writes the app icons (build/icon.icns, build/icon.ico with the 256 px image first, which
// build/linux.cjs takes for Linux), the menu-bar icons and their animation frames
// (src/assets/tray/), and the README wordmarks (assets/). Pause and warning stay as they are.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(process.env.RECORD_MD_PLAYWRIGHT_MODULE || 'playwright');
const { ORANGE, appIcon, glyph, lockupMark } = require('./mark.cjs');

const root = path.join(__dirname, '..');
const tray = path.join(root, 'src/assets/tray');

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  // One SVG to one PNG of exactly size × size pixels, with a transparent background.
  async function png(svg, size, file) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
    );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, omitBackground: true });
  }

  // App icons.
  const iconset = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-icon-')) + '/icon.iconset';
  fs.mkdirSync(iconset);
  for (const s of [16, 32, 128, 256, 512]) {
    await png(appIcon(), s, `${iconset}/icon_${s}x${s}.png`);
    await png(appIcon(), s * 2, `${iconset}/icon_${s}x${s}@2x.png`);
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', path.join(root, 'build/icon.icns')]);
  const icoSizes = [256, 128, 64, 48, 32, 24, 16];
  const images = [];
  for (const s of icoSizes) {
    const f = path.join(path.dirname(iconset), `ico-${s}.png`);
    await png(appIcon(), s, f);
    images.push(fs.readFileSync(f));
  }
  fs.writeFileSync(path.join(root, 'build/icon.ico'), ico(icoSizes, images));

  // Menu bar. Template images are one colour (macOS draws them to suit the bar); the recording
  // frames are orange, as the earlier mark's were.
  const both = async (svg, base) => {
    await png(svg, 16, `${base}.png`);
    await png(svg, 32, `${base}@2x.png`);
  };
  await both(glyph('#000'), `${tray}/recordTemplate`);
  for (let i = 0; i < 8; i++) {
    const opacity = 0.18 + 0.82 * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 8));
    await both(glyph('#000', '#000', { opacity }), `${tray}/busy/record-busy-${pad(i)}Template`);
  }
  for (let i = 0; i < 12; i++) {
    const scale = 0.55 + 0.6 * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 12));
    await both(glyph(ORANGE, ORANGE, { scale }), `${tray}/recording/record-recording-${pad(i)}`);
  }

  // README wordmarks, for light and dark pages.
  for (const [name, ink] of [['light', '#17171a'], ['dark', '#f2f2f4']]) {
    await page.setViewportSize({ width: 560, height: 128 });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}div{display:inline-flex;align-items:baseline;gap:0.3em;padding:34px 8px 0;height:94px;font:600 72px/1 -apple-system,BlinkMacSystemFont,"Inter",sans-serif;color:${ink};letter-spacing:-1.5px}svg{height:0.72em;width:1.04em}</style><div>${lockupMark(ink, ORANGE)}<span>Record.md</span></div>`,
    );
    const box = await page.locator('div').boundingBox();
    await page.screenshot({ path: path.join(root, `assets/record-md-wordmark-${name}.png`), omitBackground: true, clip: { x: 0, y: 0, width: Math.ceil(box.width), height: 128 } });
  }
  await browser.close();
  console.log('Icons written.');
}

const pad = (i) => String(i).padStart(2, '0');

// An .ico of PNG images, in the order given.
function ico(sizes, images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((data, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], e);
    header.writeUInt8(sizes[i] >= 256 ? 0 : sizes[i], e + 1);
    header.writeUInt16LE(1, e + 4); // colour planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images]);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
