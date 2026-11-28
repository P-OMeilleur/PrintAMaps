const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route(/overpass|mail\.ru/, async (route) => {
    const q = decodeURIComponent(route.request().postData().slice(5));
    const [s, w, n, e] = q.match(/\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/).slice(1).map(Number);
    const L = (fx, fy) => ({ lat: s + (n - s) * fy, lon: w + (e - w) * fx });
    const els = [];
    // a north-south road through the middle and a big building at the center
    els.push({ type: 'way', id: 1, tags: { highway: 'primary' }, geometry: [L(0.5, 0), L(0.5, 1)] });
    els.push({ type: 'way', id: 2, tags: { building: 'yes', height: '40' }, geometry: [L(0.45, 0.45), L(0.55, 0.45), L(0.55, 0.55), L(0.45, 0.55), L(0.45, 0.45)] });
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ elements: els }) });
  });
  await page.route(/basemaps|tile\.openstreetmap|opentopomap|fonts\./, (r) => r.abort());
  await page.goto('file://' + process.cwd() + '/dist/index.html');
  await page.fill('#size', '450'); await page.dispatchEvent('#size', 'input');
  // rotate with the handle
  const off = await page.locator('#map').boundingBox();
  const rh = await page.locator('.sel-rot').boundingBox();
  const c = await page.evaluate(() => { const s = PrintAMaps.sel; const p = PrintAMaps.map.latLngToContainerPoint(s.c); return [p.x, p.y]; });
  const sx = rh.x + rh.width / 2, sy = rh.y + rh.height / 2;
  const cx = off.x + c[0], cy = off.y + c[1];
  const R = cy - sy;
  // rotate to 45° clockwise: handle moves to upper-right
  await page.mouse.move(sx, sy); await page.mouse.down();
  await page.mouse.move(cx + R * Math.sin(Math.PI / 8), cy - R * Math.cos(Math.PI / 8), { steps: 4 });
  await page.mouse.move(cx + R * Math.sin(Math.PI / 4), cy - R * Math.cos(Math.PI / 4), { steps: 4 });
  await page.mouse.up();
  console.log('angle after handle drag:', await page.inputValue('#angle'), '|', await page.textContent('#selInfo'));
  // resize a corner after rotating
  const before = await page.evaluate(() => [Math.round(PrintAMaps.sel.w), Math.round(PrintAMaps.sel.h)]);
  const h = (await page.locator('.sel-handle').all())[2];
  const hb = await h.boundingBox();
  await page.mouse.move(hb.x + 8, hb.y + 8); await page.mouse.down(); await page.mouse.move(hb.x - 52, hb.y - 52, { steps: 5 }); await page.mouse.up();
  console.log('size before/after resize:', before, await page.evaluate(() => [Math.round(PrintAMaps.sel.w), Math.round(PrintAMaps.sel.h), PrintAMaps.sel.a]));
  // move
  const c0 = await page.evaluate(() => PrintAMaps.sel.c);
  const cc = await page.evaluate(() => { const p = PrintAMaps.map.latLngToContainerPoint(PrintAMaps.sel.c); return [p.x, p.y]; });
  await page.mouse.move(off.x + cc[0] + 60, off.y + cc[1] + 10); await page.mouse.down(); await page.mouse.move(off.x + cc[0] + 120, off.y + cc[1] + 10, { steps: 5 }); await page.mouse.up();
  const c1 = await page.evaluate(() => PrintAMaps.sel.c);
  console.log('moved east:', c1.lng > c0.lng, 'angle kept:', await page.evaluate(() => PrintAMaps.sel.a));
  // typed angle
  await page.fill('#angle', '30'); await page.dispatchEvent('#angle', 'input');
  await page.screenshot({ path: 'test/rot-map.png' });
  await page.click('#genBtn');
  await page.waitForFunction(() => document.getElementById('status').dataset.kind, null, { timeout: 120000 });
  console.log('status:', await page.textContent('#status'));
  // check: in the model, the N-S road should be rotated: at 30° clockwise zone, a north-south line appears tilted.
  const r = await page.evaluate(() => {
    const m = PrintAMaps.current; const out = [];
    for (const t of m.tiles) for (const x of t.meshes) {
      const I = x.indices, P = x.positions, e = new Map();
      for (let k = 0; k < I.length; k += 3) for (let q = 0; q < 3; q++) { const a = I[k + q], b = I[k + (q + 1) % 3];
        const ka = P[3*a].toFixed(4)+','+P[3*a+1].toFixed(4)+','+P[3*a+2].toFixed(4), kb = P[3*b].toFixed(4)+','+P[3*b+1].toFixed(4)+','+P[3*b+2].toFixed(4);
        const kk = ka + '|' + kb; e.set(kk, (e.get(kk) || 0) + 1); }
      let bad = 0; for (const [k, c] of e) { const [a, b] = k.split('|'); if ((e.get(b + '|' + a) || 0) !== c) bad++; }
      out.push(t.label + ':' + x.id + ' bad=' + bad);
    }
    // building centroid (global mm) should be near model center
    let bx = 0, by = 0, n = 0;
    for (const t of m.tiles) for (const x of t.meshes) if (x.id === 'buildings') for (let k = 0; k < x.positions.length; k += 3) { bx += x.positions[k] + t.x0; by += x.positions[k + 1] + t.y0; n++; }
    return { out, bcent: n ? [(bx / n).toFixed(1), (by / n).toFixed(1)] : null, size: m.info.sizeMm.map((v) => v.toFixed(1)), angle: m.info.angle };
  });
  console.log(JSON.stringify(r));
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test/rot-preview.png' });
  await browser.close();
})();
