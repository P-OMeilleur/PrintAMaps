// Saved map data: the second Generate of the same zone downloads nothing and gives the same model;
// a small move reuses the OpenStreetMap data; it survives a reload; Clear empties it.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs');
const assert = (ok, msg) => { console.log((ok ? 'ok: ' : 'FAIL: ') + msg); if (!ok) process.exitCode = 1; };
const OSM = JSON.stringify({ elements: [
  { type: 'way', id: 1, tags: { highway: 'primary' }, geometry: [{ lat: 45.500, lon: -73.585 }, { lat: 45.509, lon: -73.570 }] },
  { type: 'way', id: 2, tags: { building: 'yes', 'building:levels': '3' }, geometry: [{ lat: 45.5045, lon: -73.578 }, { lat: 45.5045, lon: -73.5772 }, { lat: 45.5051, lon: -73.5772 }, { lat: 45.5051, lon: -73.578 }, { lat: 45.5045, lon: -73.578 }] },
] });
(async () => {
  const html = fs.readFileSync('dist/index.html');
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(html); }).listen(8798);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('pageerror:', e.message); process.exitCode = 1; });
  let nOsm = 0, nElev = 0;
  await page.route(/overpass|mail\.ru/, (r) => { nOsm++; r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: OSM }); });
  page.on('request', (r) => { if (/elevation-tiles/.test(r.url())) nElev++; });
  await page.route(/basemaps|tile\.openstreetmap|opentopomap|fonts\./, (r) => r.abort());
  await page.goto('http://127.0.0.1:8798/');
  await page.evaluate(() => PrintAMaps.map.setView([45.5048, -73.5772], 16));
  await page.click('#viewBtn');
  const gen = async () => {
    await page.evaluate(() => { document.getElementById('status').dataset.kind = ''; });
    await page.click('#genBtn');
    await page.waitForFunction(() => document.getElementById('status').dataset.kind, null, { timeout: 180000 });
    await page.waitForTimeout(400);
    return page.evaluate(() => {
      let h = 0, n = 0;
      for (const t of PrintAMaps.current.tiles) for (const m of t.meshes) { n += m.triCount; for (let i = 0; i < m.positions.length; i += 97) h = (h * 31 + Math.round(m.positions[i] * 1000)) | 0; }
      return { n, h, status: document.getElementById('status').textContent, cache: document.getElementById('cacheInfo').textContent };
    });
  };
  console.log('before:', await page.textContent('#cacheInfo'));
  const a = await gen(); const o1 = nOsm, e1 = nElev;
  console.log('1st:', o1, 'osm,', e1, 'elev |', a.status, '|', a.cache);
  const b = await gen();
  console.log('2nd:', nOsm - o1, 'osm,', nElev - e1, 'elev |', b.status);
  assert(nOsm === o1 && nElev === e1, 'second run downloads nothing');
  assert(a.n === b.n && a.h === b.h, 'same model from saved data');
  // small move east (2% of width): OSM reused
  await page.evaluate(() => { const s = PrintAMaps.sel; PrintAMaps.map.panBy([0, 0]); });
  await page.evaluate(() => { const S = PrintAMaps.sel; const d = (S.w * 0.02) / (Math.cos(S.c.lat * Math.PI / 180) * 111320); window.__move = d; });
  await page.evaluate(() => PrintAMaps.applyProject(Object.assign(PrintAMaps.projectState(), { zone: Object.assign(PrintAMaps.projectState().zone, { lng: PrintAMaps.sel.c.lng + window.__move }) })));
  const o2 = nOsm; const c = await gen();
  assert(nOsm === o2, 'small move reuses saved OpenStreetMap data: ' + c.status);
  // big move: new download
  await page.evaluate(() => PrintAMaps.applyProject(Object.assign(PrintAMaps.projectState(), { zone: Object.assign(PrintAMaps.projectState().zone, { lng: PrintAMaps.sel.c.lng + window.__move * 30 }) })));
  const o3 = nOsm; await gen();
  assert(nOsm === o3 + 1, 'big move downloads again');
  // reload: still saved
  await page.reload();
  console.log('after reload:', await page.textContent('#cacheInfo'));
  const o4 = nOsm, e4 = nElev; const d = await gen();
  assert(nOsm === o4 && nElev === e4, 'saved data survives a reload: ' + d.status);
  // turn off buildings: subset of layers, still reused
  await page.uncheck('#useBuildings'); const o5 = nOsm; await gen();
  assert(nOsm === o5, 'fewer layers reuse the saved data');
  await page.check('#useBuildings');
  await page.locator('section:has(#genBtn)').screenshot({ path: 'test/cache-info.png' });
  // clear
  await page.click('#cacheClear'); await page.waitForTimeout(300);
  console.log('after clear:', await page.textContent('#cacheInfo'));
  const o6 = nOsm, e6 = nElev; await gen();
  assert(nOsm === o6 + 1 && nElev > e6, 'after Clear it downloads again');
  await browser.close(); srv.close();
})();
