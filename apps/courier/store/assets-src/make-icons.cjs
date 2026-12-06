// Draws the Night Drive app icons, splash, notification icon and Play feature graphic into
// store/assets. Needs Playwright with Chromium (not a dependency of the app):
//   node store/assets-src/make-icons.cjs store/assets
/* eslint-disable */
const { chromium } = require('playwright');
const fs = require('fs');
const out = process.argv[2];
// The Night Drive mark: a route from a pickup dot to a drop-off pin, mint on near-black.
const mark = (c, stroke = 64) => `
  <g transform="translate(-28 47)"><path d="M300 720 C 380 640, 470 620, 560 520" fill="none" stroke="${c}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="1 105" />
  <circle cx="300" cy="720" r="70" fill="${c}"/>
  <path d="M700 140 c -88 0 -150 66 -150 148 c 0 104 150 252 150 252 s 150 -148 150 -252 c 0 -82 -62 -148 -150 -148 z" fill="${c}"/>
  <circle cx="700" cy="290" r="52" fill="BG"/></g>`;
const files = {
  'icon.png': [
    1024,
    1024,
    `<rect width="1024" height="1024" fill="url(#g)"/>${mark('#2BD48F').replace('BG', '#101815')}`,
  ],
  // Adaptive foreground: the system masks to a circle or squircle; keep the mark in the middle 66%.
  'adaptive-icon.png': [
    1024,
    1024,
    `<g transform="translate(512 512) scale(0.62) translate(-512 -512)">${mark('#2BD48F').replace('BG', '#0E1311')}</g>`,
  ],
  'adaptive-monochrome.png': [
    1024,
    1024,
    `<g transform="translate(512 512) scale(0.62) translate(-512 -512)"><mask id="m"><rect width="1024" height="1024" fill="white"/><circle cx="672" cy="337" r="52" fill="black"/></mask><g mask="url(#m)">${mark('#000000').replace(/<circle cx="700" cy="290" r="52" fill="BG"\/>/, '')}</g></g>`,
  ],
  'splash.png': [1024, 1024, `<g>${mark('#2BD48F').replace('BG', '#0E1311')}</g>`],
  'notification-icon.png': [
    96,
    96,
    `<g transform="scale(0.09375)"><mask id="m"><rect width="1024" height="1024" fill="white"/><circle cx="672" cy="337" r="52" fill="black"/></mask><g mask="url(#m)">${mark('#FFFFFF', 80).replace(/<circle cx="700" cy="290" r="52" fill="BG"\/>/, '')}</g></g>`,
  ],
  'feature-graphic.png': [
    1024,
    500,
    `<rect width="1024" height="500" fill="url(#g)"/><g transform="translate(30 10) scale(0.45)">${mark('#2BD48F').replace('BG', '#111915')}</g>
    <text x="430" y="240" font-family="Inter, Roboto, Arial, sans-serif" font-size="54" font-weight="800" fill="#EEF3F0">Mondapac Courier</text>
    <text x="430" y="300" font-family="Inter, Roboto, Arial, sans-serif" font-size="32" font-weight="600" fill="#93A69D">Deliveries, step by step</text>`,
  ],
};
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [name, [w, h, body]] of Object.entries(files)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16201C"/><stop offset="1" stop-color="#0B100E"/></linearGradient></defs>${body}</svg>`;
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${svg}</body></html>`,
    );
    await page.screenshot({
      path: `${out}/${name}`,
      omitBackground: true,
      clip: { x: 0, y: 0, width: w, height: h },
    });
  }
  await browser.close();
})();
