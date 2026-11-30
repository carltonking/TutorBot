import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = new URL("../../../", import.meta.url);
const path = (name: string) => fileURLToPath(new URL(name, root));
const source = path("packages/ui-tokens/assets/tutorbot-icon-source.jpg");
const BLACK = "#000000";

// The artwork is a full-bleed 1920px square: a graduate-cap character whose face runs off the
// bottom edge. Full-bleed icons use it as drawn; padded icons (maskable, Android adaptive)
// complete the face first so nothing is cut inside the launcher's safe zone.
const FACE = { cx: 1087, cy: 1670, r: 677 };
const BOUNDS = { left: 170, top: 690, right: 1765, bottom: FACE.cy + FACE.r };

const square = await sharp(source)
  .resize(1024, 1024)
  .flatten({ background: BLACK })
  .png()
  .toBuffer();
const mask = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" rx="200" fill="white"/></svg>',
);
async function roundedCorners(input: Buffer) {
  return sharp(input)
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}
const rounded = await roundedCorners(square);

/** The character with its whole face, centred in a square of its own, at `fraction` of its height. */
async function paddedCharacter(size: number, fraction: number) {
  const canvas = 4200;
  const offset = 1140;
  const face = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}"><defs><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${offset + 1100}" cy="${offset + 1920}" r="700"><stop offset="0" stop-color="#f6f6f6"/><stop offset="1" stop-color="#e5e5e5"/></radialGradient></defs><circle cx="${offset + FACE.cx}" cy="${offset + FACE.cy}" r="${FACE.r}" fill="url(#g)"/></svg>`,
  );
  const art = await sharp(source).flatten({ background: BLACK }).png().toBuffer();
  const whole = await sharp({
    create: { width: canvas, height: canvas, channels: 3, background: BLACK },
  })
    .composite([{ input: face }, { input: art, left: offset, top: offset }])
    .png()
    .toBuffer();
  const side = Math.round((BOUNDS.bottom - BOUNDS.top) / fraction);
  const centerX = offset + (BOUNDS.left + BOUNDS.right) / 2;
  const centerY = offset + (BOUNDS.top + BOUNDS.bottom) / 2;
  return sharp(whole)
    .extract({
      left: Math.round(centerX - side / 2),
      top: Math.round(centerY - side / 2),
      width: side,
      height: side,
    })
    .resize(size, size)
    .png()
    .toBuffer();
}

async function png(input: Buffer, name: string, size: number) {
  await sharp(input).resize(size, size).png().toFile(path(name));
}

// PNG frames in ICO are supported by modern Windows and browser favicon loaders.
async function ico(input: Buffer, name: string, sizes: number[]) {
  const frames = await Promise.all(sizes.map((size) => sharp(input).resize(size).png().toBuffer()));
  const header = Buffer.alloc(6 + frames.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach((frame, index) => {
    const entry = 6 + index * 16;
    const size = sizes[index] ?? 0;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(frame.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
  });
  await writeFile(path(name), Buffer.concat([header, ...frames]));
}

// Icon Composer's layer for the macOS and iOS app icon.
await sharp(source)
  .resize(1024, 1024)
  .flatten({ background: BLACK })
  .png()
  .toFile(path("packages/ui-tokens/assets/TutorBot.icon/Assets/tutorbot.png"));

const publicDir = "apps/web/public";
await png(rounded, `${publicDir}/favicon-16x16.png`, 16);
await png(rounded, `${publicDir}/favicon-32x32.png`, 32);
await png(rounded, `${publicDir}/favicon.png`, 128);
await png(square, `${publicDir}/apple-touch-icon.png`, 180);
await png(square, `${publicDir}/icon-192.png`, 192);
await png(square, `${publicDir}/icon-512.png`, 512);
// A launcher may crop these to a circle, so the character sits inside the safe zone.
const maskable = await paddedCharacter(512, 0.72);
await png(maskable, `${publicDir}/icon-maskable-192.png`, 192);
await png(maskable, `${publicDir}/icon-maskable-512.png`, 512);
await ico(rounded, `${publicDir}/favicon.ico`, [16, 32, 48]);

await png(rounded, "apps/mobile/assets/favicon.png", 128);
await sharp(square).removeAlpha().png().toFile(path("apps/mobile/assets/icon.png"));
await sharp({ create: { width: 1024, height: 1024, channels: 3, background: BLACK } })
  .png()
  .toFile(path("apps/mobile/assets/icon-background.png"));
// The in-app mark, and the copy the iOS widgets bundle.
for (const name of [
  "apps/mobile/assets/app-mark.png",
  "apps/mobile/ios-widgets/Assets.xcassets/AppMark.imageset/app-mark.png",
]) {
  await sharp(square).removeAlpha().resize(192, 192).png().toFile(path(name));
}

// Android supplies its own mask, so the adaptive foreground keeps the character in the central
// 61% and the background layer is plain black.
const adaptive = await paddedCharacter(1024, 0.56);
await sharp(adaptive).png().toFile(path("apps/mobile/assets/adaptive-icon.png"));
// Themed launchers and notifications read only alpha: the cap and face are opaque, the eyes clear.
const silhouette = await sharp(adaptive)
  .greyscale()
  .linear(5, -60)
  .toColourspace("b-w")
  .raw()
  .toBuffer();
const white = await sharp({
  create: { width: 1024, height: 1024, channels: 3, background: "white" },
})
  .raw()
  .toBuffer();
async function silhouettePng(size: number, name: string) {
  const alpha = await sharp(silhouette, { raw: { width: 1024, height: 1024, channels: 1 } })
    .resize(size, size)
    .extractChannel(0)
    .raw()
    .toBuffer();
  const rgb = await sharp(white, { raw: { width: 1024, height: 1024, channels: 3 } })
    .resize(size, size)
    .raw()
    .toBuffer();
  await sharp(rgb, { raw: { width: size, height: size, channels: 3 } })
    .joinChannel(alpha, { raw: { width: size, height: size, channels: 1 } })
    .png()
    .toFile(path(name));
}
await silhouettePng(1024, "apps/mobile/assets/monochrome-icon.png");
await silhouettePng(72, "apps/mobile/assets/notification-icon.png");

// The splash shows the icon plate on either splash colour, with transparent padding around it.
await sharp(rounded)
  .resize(620, 620)
  .extend({ top: 202, bottom: 202, left: 202, right: 202, background: "transparent" })
  .png()
  .toFile(path("apps/mobile/assets/splash-icon.png"));

await png(square, "apps/desktop/assets/icon.png", 1024);
await ico(rounded, "apps/desktop/assets/icon.ico", [16, 32, 48, 64, 128, 256]);

// The pre-Tahoe Dock shape: a rounded plate inset from the canvas, with a soft shadow below it.
const SIZE = 1024;
const PLATE = 824;
const INSET = (SIZE - PLATE) / 2;
const plateMask = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${PLATE}" height="${PLATE}"><rect width="${PLATE}" height="${PLATE}" rx="185" fill="white"/></svg>`,
);
const shadow = await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><rect x="${INSET}" y="${INSET + 12}" width="${PLATE}" height="${PLATE}" rx="185" fill="black" fill-opacity="0.45"/></svg>`,
  ),
)
  .blur(16)
  .png()
  .toBuffer();
const plate = await sharp(square)
  .resize(PLATE, PLATE)
  .composite([{ input: plateMask, blend: "dest-in" }])
  .png()
  .toBuffer();
await sharp(shadow)
  .composite([{ input: plate, top: INSET, left: INSET }])
  .png()
  .toFile(path("apps/desktop/assets/icon-macos.png"));

// The social card pairs the mark with the name on the same black as the icon.
await mkdir(path("apps/web/public"), { recursive: true });
const mark = await sharp(rounded).resize(220, 220).png().toBuffer();
const text = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="220"><text x="0" y="150" font-family="Helvetica, Arial, sans-serif" font-size="128" font-weight="700" fill="#ffffff">TutorBot</text></svg>',
);
await sharp({ create: { width: 1200, height: 630, channels: 3, background: BLACK } })
  .composite([
    { input: mark, left: 150, top: 205 },
    { input: text, left: 410, top: 205 },
  ])
  .png()
  .toFile(path("apps/web/public/og-image.png"));
