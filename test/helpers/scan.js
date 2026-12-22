'use strict';
// Reads the QR code off a picture of the panel, as a camera would. jsqr.js is jsqr 1.4.0 (Apache-2.0).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jsqr = fs.readFileSync(path.join(__dirname, 'jsqr.js'), 'utf8');

async function scanner(t, x) {
  const shot = path.join(os.tmpdir(), 'coaster-scan-' + process.pid + '.png');
  t.after(() => fs.rmSync(shot, { force: true }));
  await x.evaluate(`{ const module = undefined, exports = undefined, define = undefined; (function () { ${jsqr} }).call(window); } 0`);
  return async (name) => {
    await x.screenshot(shot, { width: 360, height: 640 });
    if (process.env.SHOTS) fs.copyFileSync(shot, process.env.SHOTS + name + '.png');
    return x.evaluate(`(async () => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob('${fs.readFileSync(shot, 'base64')}'), (c) => c.charCodeAt(0))]));
      const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
      const g = c.getContext('2d'); g.drawImage(image, 0, 0);
      const r = jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height); return r && r.data;
    })()`);
  };
}
module.exports = { scanner };
