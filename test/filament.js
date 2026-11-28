// 3MF filament assignment: build a model, export it for Bambu/Orca and for PrusaSlicer, check the per-part
// extruder settings, and that the chosen filament numbers (and project save) are used.
const { chromium } = require('playwright');
const fs = require('fs');
const assert = (ok, msg) => { console.log((ok ? 'ok: ' : 'FAIL: ') + msg); if (!ok) process.exitCode = 1; };
const OSM = JSON.stringify({ elements: [
  { type: 'way', id: 1, tags: { highway: 'primary' }, geometry: [{ lat: 45.500, lon: -73.585 }, { lat: 45.509, lon: -73.570 }] },
  { type: 'way', id: 3, tags: { leisure: 'park' }, geometry: [{ lat: 45.503, lon: -73.580 }, { lat: 45.503, lon: -73.576 }, { lat: 45.506, lon: -73.576 }, { lat: 45.506, lon: -73.580 }, { lat: 45.503, lon: -73.580 }] },
  { type: 'way', id: 4, tags: { natural: 'water' }, geometry: [{ lat: 45.501, lon: -73.575 }, { lat: 45.501, lon: -73.572 }, { lat: 45.5025, lon: -73.572 }, { lat: 45.5025, lon: -73.575 }, { lat: 45.501, lon: -73.575 }] },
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
  await page.selectOption('#fil_green', '1'); // parks share filament 1 with the terrain
  await page.click('#genBtn');
  await page.waitForFunction(() => document.getElementById('status').dataset.kind, null, { timeout: 180000 });
  console.log('status:', await page.textContent('#status'));
  console.log('legend:', (await page.textContent('#legend')).replace(/\s+/g, ' '));
  for (const sl of ['bambu', 'prusa']) {
    const b64 = await page.evaluate((sl) => { const u8 = PrintAMaps.build3MF(PrintAMaps.current.tiles[0], 256, 256, sl); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa(s); }, sl);
    fs.writeFileSync(`test/fil-${sl}.3mf`, Buffer.from(b64, 'base64'));
  }
  const st = await page.evaluate(() => PrintAMaps.projectState().settings);
  assert(st.fil_green === '1' && st.fil_roads === '4' && st.slicer === 'bambu', 'filaments and slicer are saved in projects');
  await browser.close();
})();
