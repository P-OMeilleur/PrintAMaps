// Wall cut: fit the zone to the sample wall, generate, and check that every part is watertight, the base covers
// the wall's area minus its door and window, and nothing is built inside the openings or past the outline.
const { chromium } = require('playwright');
const assert = (ok, msg) => { console.log((ok ? 'ok: ' : 'FAIL: ') + msg); if (!ok) process.exitCode = 1; };
const OSM = JSON.stringify({ elements: [
  { type: 'way', id: 1, tags: { highway: 'primary' }, geometry: [{ lat: 45.500, lon: -73.585 }, { lat: 45.509, lon: -73.570 }] },
  { type: 'way', id: 2, tags: { highway: 'residential' }, geometry: [{ lat: 45.509, lon: -73.585 }, { lat: 45.500, lon: -73.570 }] },
  { type: 'way', id: 3, tags: { leisure: 'park' }, geometry: [{ lat: 45.503, lon: -73.581 }, { lat: 45.503, lon: -73.574 }, { lat: 45.507, lon: -73.574 }, { lat: 45.507, lon: -73.581 }, { lat: 45.503, lon: -73.581 }] },
] });
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => { console.log('pageerror:', e.message); process.exitCode = 1; });
  await page.route(/overpass|mail\.ru/, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: OSM }));
  await page.route(/basemaps|tile\.openstreetmap|opentopomap|fonts\./, (r) => r.abort());
  await page.goto('file://' + process.cwd() + '/dist/index.html');
  await page.evaluate(() => PrintAMaps.map.setView([45.5048, -73.5772], 16));
  await page.click('#viewBtn');
  await page.fill('#size', '3600'); await page.dispatchEvent('#size', 'input'); // about 3.6 mm per metre, so roads show
  await page.setInputFiles('#wallFile', 'docs/samples/sample-wall.dxf');
  await page.waitForFunction(() => document.getElementById('wallInfo').textContent.length > 0);
  await page.click('#wallFit');
  await page.selectOption('#bedPreset', '300x300'); // 3600 x 2400 mm -> 12 x 9 tiles
  await page.click('details summary'); await page.fill('#res', '2');
  console.log('wall:', await page.textContent('#wallInfo'));
  await page.click('#genBtn');
  await page.waitForFunction(() => document.getElementById('status').dataset.kind, null, { timeout: 300000 });
  console.log('status:', await page.textContent('#status'));
  const r = await page.evaluate(() => {
    const M = PrintAMaps.current, W = M.info.sizeMm[0], H = M.info.sizeMm[1];
    let bad = 0, area = 0, inOpening = 0, outside = 0, tiles = 0, parts = 0;
    // wall in model mm: fitted, so (0,0) = wall's bottom-left corner
    const opening = (x, y) => (x > 2500 + 1 && x < 3400 - 1 && y < 2100 - 1) || (x > 600 + 1 && x < 1600 - 1 && y > 1000 + 1 && y < 1800 - 1);
    for (const t of M.tiles) {
      tiles++;
      for (const m of t.meshes) {
        parts++;
        const P = m.positions, I = m.indices, e = new Map();
        for (let k = 0; k < I.length; k += 3) for (let q = 0; q < 3; q++) { const a = I[k + q], b = I[k + (q + 1) % 3]; const key = a + '_' + b; e.set(key, (e.get(key) || 0) + 1); }
        for (const [key, c] of e) { const [a, b] = key.split('_'); if ((e.get(b + '_' + a) || 0) !== c) bad++; }
        for (let k = 0; k < I.length; k += 3) {
          const A = I[k] * 3, B = I[k + 1] * 3, C = I[k + 2] * 3;
          const ux = P[B] - P[A], uy = P[B + 1] - P[A + 1], vx = P[C] - P[A], vy = P[C + 1] - P[A + 1];
          const cz = (ux * vy - uy * vx) / 2;
          const gx = t.x0 + (P[A] + P[B] + P[C]) / 3, gy = t.y0 + (P[A + 1] + P[B + 1] + P[C + 1]) / 3;
          if (m.id === 'terrain' && cz > 0) area += cz;
          if (Math.abs(cz) > 1e-6) { if (opening(gx, gy)) inOpening++; if (gx < -3 || gy < -3 || gx > W + 3 || gy > H + 3) outside++; }
        }
      }
    }
    return { bad, area, inOpening, outside, tiles, parts, W, H, labels: M.tiles.map((t) => t.label).join(' ') };
  });
  console.log(JSON.stringify(r));
  console.log('legend:', (await page.textContent('#legend')).replace(/\s+/g, ' '), '|', await page.textContent('#modelInfo'));
  const expect = 3600 * 2400 - 900 * 2100 - 1000 * 800;
  assert(r.bad === 0, `all ${r.parts} parts in ${r.tiles} tiles are watertight`);
  assert(Math.abs(r.area - expect) / expect < 0.01, `base area ${(r.area / 1e6).toFixed(3)} m² ≈ wall minus openings ${(expect / 1e6).toFixed(3)} m²`);
  assert(r.inOpening === 0, 'nothing inside the door or window');
  assert(r.outside === 0, 'nothing past the outline');
  assert(r.parts > r.tiles, 'roads and parks are built too');
  // The preview of a full-size wall is slow in headless software rendering; SHOT=1 saves a picture (use a coarse grid).
  if (process.env.SHOT) { await page.waitForTimeout(4000); await page.screenshot({ path: 'test/cut-preview.png' }); }
  await browser.close();
})();
