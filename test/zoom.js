const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.route(/overpass|mail\.ru/, async (route) => {
    const q = decodeURIComponent(route.request().postData().slice(5));
    const [s, w, n, e] = q.match(/\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/).slice(1).map(Number);
    const L = (fx, fy) => ({ lat: s + (n - s) * fy, lon: w + (e - w) * fx });
    const els = [{ type: 'way', id: 1, tags: { highway: 'residential' }, geometry: [L(0.1, 0.2), L(0.5, 0.45), L(0.9, 0.5)] },
      { type: 'way', id: 2, tags: { waterway: 'river' }, geometry: [L(0.1, 0.8), L(0.3, 0.6), L(0.6, 0.7), L(0.9, 0.62)] },
      { type: 'way', id: 3, tags: { leisure: 'park' }, geometry: (() => { const a = Array.from({ length: 40 }, (_, k) => L(0.3 + 0.12 * Math.cos(k / 40 * 6.283), 0.3 + 0.12 * Math.sin(k / 40 * 6.283))); a.push(a[0]); return a; })() }];
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ elements: els }) });
  });
  await page.route(/basemaps|tile\.openstreetmap|opentopomap|fonts\./, (r) => r.abort());
  await page.goto('file://' + process.cwd() + '/' + process.argv[2]);
  await page.fill('#exag', '0'); await page.click('#genBtn');
  await page.waitForFunction(() => document.getElementById('status').dataset.kind, null, { timeout: 120000 });
  console.log(await page.evaluate(() => PrintAMaps.current.tiles[0].meshes.map((m) => m.id + ':' + m.triCount).join(' ')));
  await page.mouse.move(800, 400); for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -300);
  await page.waitForTimeout(600);
  await page.screenshot({ path: process.argv[3], clip: { x: 340, y: 45, width: 940, height: 755 } });
  await browser.close();
})();
