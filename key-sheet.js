// One key on one page to print or keep, as a PDF: the key as text and as a QR code. Made here, with
// nothing sent anywhere. Written by hand, as Sidecar's pdf-backup.js is, but plainer: rectangles,
// curves and the fonts every PDF reader has, so no PDF library is needed.
//
// Those fonts have Latin letters only, so the page is in English in every language, and a name
// loses the letters it cannot show. The sheet has the plain key or the encrypted one, never both.
(function (root) {
  'use strict';
  const PAPER = { letter: [612, 792], a4: [595, 842] };
  const MARGIN = 54;
  const INK = '0.09 0.09 0.11';
  const GRAY = '0.4 0.4 0.43';
  const ORANGE = '0.918 0.467 0.184';
  // brand/logo-horizontal.svg, with its arcs as curves.
  const LOGO = { w: 1590.17, h: 480 };
  const MARK = 'M0 240C0 372.5 107.5 480 240 480C372.5 480 480 372.5 480 240C480 107.5 372.5 0 240 0C107.5 0 0 107.5 0 240ZM135.4 433.5C52.7 388.8 7.5 296.5 23 203.8C38.5 111.1 111.1 38.5 203.8 23C296.5 7.5 388.8 52.7 433.5 135.4C446.4 159.3 446.4 188.1 433.3 211.9C420.2 235.7 396 251.3 368.9 253.2C306.9 257.7 257.7 306.9 253.2 368.9C251.3 396 235.7 420.2 211.9 433.3C188.1 446.4 159.3 446.4 135.4 433.5Z';
  const WORD = 'M660.5 301.7Q647.5 301.7 636.4 297Q625.4 292.3 617.1 283.8Q608.9 275.3 604.5 264.1Q600 252.9 600 240Q600 227.1 604.5 215.9Q608.9 204.7 617.1 196.3Q625.4 187.9 636.4 183.1Q647.5 178.3 660.5 178.3Q675.1 178.3 685.7 183.1Q696.3 187.9 704.6 196.1L691.2 209.5Q685.9 203.7 678.3 200.4Q670.6 197.1 660.5 197.1Q651.6 197.1 644.2 200.2Q636.9 203.3 631.5 209.1Q626.1 214.8 623.1 222.7Q620.2 230.6 620.2 240Q620.2 249.4 623.1 257.3Q626.1 265.2 631.5 270.9Q636.9 276.7 644.2 279.8Q651.6 282.9 660.5 282.9Q671.5 282.9 679.1 279.5Q686.7 276.2 692.1 270.3L705.4 283.7Q697.2 292.1 686.1 296.9Q674.9 301.7 660.5 301.7ZM813.5 301.7Q800.6 301.7 789.5 296.9Q778.3 292.1 769.9 283.6Q761.5 275.1 756.8 263.9Q752.1 252.7 752.1 239.8Q752.1 227 756.8 215.8Q761.5 204.7 769.9 196.2Q778.2 187.7 789.2 183Q800.3 178.3 813.1 178.3Q826 178.3 837.1 183Q848.1 187.7 856.5 196.2Q864.9 204.7 869.6 215.9Q874.3 227.1 874.3 240Q874.3 252.9 869.6 264.1Q864.9 275.3 856.6 283.7Q848.3 292.1 837.2 296.9Q826.2 301.7 813.5 301.7ZM813.1 282.9Q825.3 282.9 834.5 277.4Q843.7 271.9 848.9 262.2Q854.1 252.5 854.1 239.8Q854.1 230.4 851.1 222.6Q848.1 214.8 842.6 209.1Q837.1 203.3 829.7 200.2Q822.2 197.1 813.1 197.1Q801.1 197.1 792 202.5Q782.8 207.9 777.6 217.5Q772.3 227.1 772.3 239.8Q772.3 249.3 775.3 257.2Q778.3 265.2 783.7 270.9Q789.1 276.5 796.7 279.7Q804.2 282.9 813.1 282.9ZM916.9 300L966.3 180L980 180L1029 300L1007.8 300L969.4 202.8L976.6 202.8L937.8 300ZM941.3 276.9L941.3 259.7L1004.9 259.7L1004.9 276.9ZM1115.5 301.7Q1101.3 301.7 1091.3 296.6Q1081.4 291.4 1073.5 281.5L1086.9 268.1Q1091.8 275.3 1098.7 279.3Q1105.5 283.4 1116.2 283.4Q1126.1 283.4 1132 279.3Q1137.9 275.1 1137.9 267.9Q1137.9 261.9 1134.9 258.2Q1131.8 254.4 1126.7 251.9Q1121.7 249.4 1115.6 247.5Q1109.5 245.5 1103.4 243Q1097.3 240.5 1092.3 236.7Q1087.2 233 1084.1 227Q1081 221 1081 211.7Q1081 201.1 1086.3 193.6Q1091.5 186.2 1100.4 182.2Q1109.3 178.3 1120.3 178.3Q1132.1 178.3 1141.5 182.9Q1150.8 187.5 1156.6 194.7L1143.3 208.1Q1138.1 202.3 1132.5 199.5Q1127 196.6 1119.8 196.6Q1110.9 196.6 1105.8 200.2Q1100.7 203.8 1100.7 210.3Q1100.7 215.8 1103.8 219.2Q1106.9 222.5 1112 224.8Q1117 227.1 1123.1 229.2Q1129.2 231.3 1135.3 233.8Q1141.4 236.4 1146.4 240.4Q1151.5 244.5 1154.6 250.8Q1157.7 257.1 1157.7 266.7Q1157.7 282.9 1146.3 292.3Q1134.9 301.7 1115.5 301.7ZM1242.4 300L1242.4 183.4L1262.1 183.4L1262.1 300ZM1203.3 198L1203.3 180L1301.2 180L1301.2 198ZM1358.3 300L1358.3 180L1378.1 180L1378.1 300ZM1371.9 300L1371.9 282L1439.1 282L1439.1 300ZM1371.9 247.4L1371.9 230.1L1433.3 230.1L1433.3 247.4ZM1371.9 198L1371.9 180L1438.2 180L1438.2 198ZM1513 249.1L1513 232.8L1543.4 232.8Q1552.5 232.8 1557.5 228.1Q1562.6 223.4 1562.6 215Q1562.6 207.4 1557.6 202.3Q1552.6 197.1 1543.5 197.1L1513 197.1L1513 180L1544.4 180Q1555.7 180 1564.3 184.5Q1572.9 189.1 1577.6 196.9Q1582.3 204.7 1582.3 214.6Q1582.3 225.1 1577.6 232.8Q1572.9 240.5 1564.3 244.8Q1555.7 249.1 1544.4 249.1ZM1499.5 300L1499.5 180L1519.2 180L1519.2 300ZM1565.3 300L1523.3 247.9L1541.7 241.2L1590.2 300Z';

  const ascii = (s) => String(s == null ? '' : s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...')
    .normalize('NFD').replace(/\s+/g, ' ').replace(/[^\x20-\x7E]/g, '').replace(/ +/g, ' ').trim();
  const escaped = (s) => ascii(s).replace(/([\\()])/g, '\\$1');
  const n = (v) => String(Math.round(v * 1000) / 1000);
  // Letter where that is the paper in the tray, A4 everywhere else, as in Sidecar.
  const LETTER = new Set(['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'PR', 'GT', 'CR', 'PA', 'DO', 'SV', 'NI', 'BZ']);
  function paperFor(locale) {
    let region = '';
    try { region = new Intl.Locale(locale).maximize().region; } catch (_) {}
    return LETTER.has(region) ? 'letter' : 'a4';
  }

  // Measured from the top of the page down. A PDF counts from the bottom up.
  function drawing(height) {
    const ops = [];
    const at = (x, y) => n(x) + ' ' + n(height - y);
    const api = {
      fill(color) { ops.push(color + ' rg'); },
      rect(x, y, w, h) { ops.push(`${at(x, y + h)} ${n(w)} ${n(h)} re f`); },
      text(x, y, words, size, font) { ops.push(`BT /${font} ${size} Tf ${at(x, y)} Td (${escaped(words)}) Tj ET`); },
      card(x, y, w, h, r) {
        const k = r * 0.4477; // how far a corner's handles sit from the corner itself
        const [e, b] = [x + w, y + h];
        ops.push(`${GRAY} RG 1 w ${at(x + r, y)} m ${at(e - r, y)} l ${at(e - k, y)} ${at(e, y + k)} ${at(e, y + r)} c ${at(e, b - r)} l `
          + `${at(e, b - k)} ${at(e - k, b)} ${at(e - r, b)} c ${at(x + r, b)} l ${at(x + k, b)} ${at(x, b - k)} ${at(x, b - r)} c `
          + `${at(x, y + r)} l ${at(x, y + k)} ${at(x + k, y)} ${at(x + r, y)} c h S`);
      },
      path(d, x, y, scale, paint) {
        let from = [0, 0];
        for (const [, c, list] of d.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
          if (c === 'Z') { ops.push('h'); continue; }
          let v = list.trim().split(' ').map(Number);
          if (c === 'Q') { // a PDF has only the other kind of curve
            const [qx, qy, ex, ey] = v;
            v = [from[0] + (qx - from[0]) * 2 / 3, from[1] + (qy - from[1]) * 2 / 3, ex + (qx - ex) * 2 / 3, ey + (qy - ey) * 2 / 3, ex, ey];
          }
          from = v.slice(-2);
          const points = [];
          for (let i = 0; i < v.length; i += 2) points.push(at(x + v[i] * scale, y + v[i + 1] * scale));
          ops.push(points.join(' ') + ' ' + { M: 'm', L: 'l', Q: 'c', C: 'c' }[c]);
        }
        ops.push(paint);
      },
      // As squares and not a picture, so it prints sharp at any size.
      qr(value, x, y, size) {
        const code = root.qrcode(0, 'M');
        code.addData(value);
        code.make();
        const count = code.getModuleCount();
        const one = size / count;
        // A little overlap, or some readers show hairlines between the squares.
        for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (code.isDark(r, c)) api.rect(x + c * one, y + r * one, one + 0.02, one + 0.02);
      },
      toString: () => ops.join('\n'),
    };
    return api;
  }

  // Everything in it is ASCII, so a character is a byte and the table of positions is right.
  function assemble(objects, info) {
    let out = '%PDF-1.4\n';
    const places = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
    const table = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + places.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')
      + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${table}\n%%EOF\n`;
    return new Blob([out], { type: 'application/pdf' });
  }

  // `key` is the nsec, or the ncryptsec when `locked`.
  function build({ key, locked, npub, name, date = new Date(), paper = 'letter' }) {
    if (!(locked ? /^ncryptsec1[a-z0-9]+$/ : /^nsec1[a-z0-9]+$/).test(key)) throw new Error('not that kind of key');
    const [width, height] = PAPER[paper];
    const c = drawing(height);
    const inner = width - MARGIN * 2;
    // Courier's letters are all 0.6 of its size wide, so this much is arithmetic.
    const middle = (words, size) => (width - words.length * 0.6 * size) / 2;

    // White, so a reader in dark mode still shows a page that scans.
    c.fill('1 1 1'); c.rect(0, 0, width, height);
    const logo = 34 / LOGO.h;
    c.fill(ORANGE); c.path(MARK, MARGIN, 54, logo, 'f*');
    c.fill(INK); c.path(WORD, MARGIN, 54, logo, 'f');

    const who = ascii(name).slice(0, 32);
    let y = 128;
    c.fill(INK); c.text(MARGIN, y, 'Nostr key backup', 20, 'F1');
    y += 26;
    if (who) { c.text(MARGIN, y, who, 13, 'F1'); y += 18; }
    c.fill(GRAY); c.text(MARGIN, y, npub, 9.5, 'F3');
    y += 16;
    c.text(MARGIN, y, date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }), 9.5, 'F2');
    y += 22;

    // One line for a plain key. The encrypted one takes three, one after another, which is how
    // Sidecar puts it back together when it reads the file.
    const lines = locked ? key.match(/.{1,54}/g) : [key];
    const size = 220;
    const top = y;
    c.fill(GRAY); c.text(MARGIN + 24, y + 30, locked ? 'Encrypted key (ncryptsec)' : 'Private key (nsec)', 10, 'F2');
    y += 54;
    c.fill(INK);
    for (const line of lines) { c.text(middle(lines[0], 11), y, line, 11, 'F4'); y += 16; }
    y += 14;
    c.qr(key, (width - size) / 2, y, size);
    y += size + 30;
    c.card(MARGIN, top, inner, y - top, 14);

    y += 30;
    const notes = locked
      ? ['Whoever has this page and its password has the account.', 'The password is not printed here. Keep the two in different places.', 'To restore the account, enter this key and its password in Coaster or Sidecar.']
      : ['Whoever has this page has the account, and nobody can reset it.', 'Keep it as you would a passport. Never send it to anyone.', 'To restore the account, enter this key in Coaster, Sidecar or another Nostr app.'];
    notes.forEach((line, i) => { c.fill(INK); c.text(MARGIN, y, line, 11, i ? 'F2' : 'F1'); y += 18; });
    c.fill(GRAY); c.text(MARGIN, height - MARGIN, 'sidecar.top/coaster', 9.5, 'F2');

    const page = c.toString();
    const font = (face) => `<< /Type /Font /Subtype /Type1 /BaseFont /${face} /Encoding /WinAnsiEncoding >>`;
    return assemble([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R /F4 8 0 R >> >> >>`,
      `<< /Length ${page.length} >>\nstream\n${page}\nendstream`,
      font('Helvetica-Bold'), font('Helvetica'), font('Courier'), font('Courier-Bold'),
      '<< /Title (Nostr key backup) /Creator (Coaster) >>',
    ], 9);
  }
  root.CoasterKeySheet = { build, paperFor };
})(self);
