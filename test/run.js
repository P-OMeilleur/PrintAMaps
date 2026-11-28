// End-to-end check: mocked Overpass data, real elevation tiles, mesh watertightness.
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('console', (m) => { if (!/ERR_|Failed to load/.test(m.text())) console.log('console:', m.type(), m.text()); });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route(/overpass|mail\.ru/, async (route) => {
    const q = decodeURIComponent(route.request().postData().slice(5));
    const m = q.match(/\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/);
    const [s, w, n, e] = m.slice(1).map(Number);
    const L = (fx, fy) => ({ lat: s + (n - s) * fy, lon: w + (e - w) * fx });
    const els = [];
    let id = 1;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      const x = 0.1 + i * 0.14, y = 0.1 + j * 0.14, d = 0.06;
      els.push({ type: 'way', id: id++, tags: { building: 'yes', 'building:levels': String(2 + i) },
        geometry: [L(x, y), L(x + d, y), L(x + d, y + d), L(x + d / 2, y + d * 1.3), L(x, y + d), L(x, y)] });
    }
    els.push({ type: 'way', id: id++, tags: { building: 'yes' }, geometry: [L(-0.05, 0.5), L(0.05, 0.5), L(0.05, 0.56), L(-0.05, 0.56), L(-0.05, 0.5)] });
    els.push({ type: 'relation', id: id++, tags: { building: 'yes', type: 'multipolygon', height: '30' }, members: [
      { role: 'outer', geometry: [L(0.8, 0.8), L(0.95, 0.8), L(0.95, 0.95)] },
      { role: 'outer', geometry: [L(0.95, 0.95), L(0.8, 0.95), L(0.8, 0.8)] },
      { role: 'inner', geometry: [L(0.85, 0.85), L(0.9, 0.85), L(0.9, 0.9), L(0.85, 0.9), L(0.85, 0.85)] }] });
    for (let i = 0; i < 5; i++) els.push({ type: 'way', id: id++, tags: { highway: i % 2 ? 'residential' : 'primary' }, geometry: [L(-0.1, 0.17 + i * 0.14), L(1.1, 0.2 + i * 0.14)] });
    els.push({ type: 'way', id: id++, tags: { waterway: 'river' }, geometry: [L(0.0, 0.0), L(0.5, 0.3), L(1.0, 0.1)] });
    els.push({ type: 'way', id: id++, tags: { natural: 'water' }, geometry: [L(0.6, 0.6), L(0.75, 0.6), L(0.75, 0.75), L(0.6, 0.75), L(0.6, 0.6)] });
    els.push({ type: 'way', id: id++, tags: { leisure: 'park' }, geometry: [L(0.02, 0.7), L(0.3, 0.7), L(0.3, 0.98), L(0.02, 0.98), L(0.02, 0.7)] });
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ elements: els }) });
  });
  await page.route(/basemaps|tile\.openstreetmap|opentopomap|fonts\./, (r) => r.abort());
  await page.goto('file://' + process.cwd() + '/dist/index.html');
  await page.evaluate(() => PrintAMaps.map.setView([45.5048, -73.5872], 15));
  await page.click('#viewBtn');
  await page.fill('#size', process.env.SIZE || '150'); await page.dispatchEvent('#size', 'input');
  console.log('sel:', await page.textContent('#selInfo'));
  await page.screenshot({ path: 'test/map.png' });
  await page.click('#genBtn');
  await page.waitForFunction(() => document.getElementById('status').dataset.kind, null, { timeout: 120000 });
  console.log('status:', await page.textContent('#status'));
  console.log('info:', await page.textContent('#modelInfo'));
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test/preview.png' });
  const res = await page.evaluate(() => {
    const m = PrintAMaps.current;
    const out = {};
    for (const t of m.tiles) for (const x of t.meshes) {
      const e = new Map(); const I = x.indices, P = x.positions;
      const key = (i) => P[3 * i].toFixed(4) + ',' + P[3 * i + 1].toFixed(4) + ',' + P[3 * i + 2].toFixed(4);
      const ids = new Map(); const w = new Uint32Array(P.length / 3);
      for (let i = 0; i < w.length; i++) { const k = key(i); if (!ids.has(k)) ids.set(k, ids.size); w[i] = ids.get(k); }
      let deg = 0;
      for (let t = 0; t < I.length; t += 3) {
        const v = [w[I[t]], w[I[t + 1]], w[I[t + 2]]];
        if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) { deg++; continue; }
        for (let k = 0; k < 3; k++) { const kk = v[k] + '_' + v[(k + 1) % 3]; e.set(kk, (e.get(kk) || 0) + 1); }
      }
      let bad = 0, dup = 0;
      for (const [k, c] of e) { const [a, b] = k.split('_'); if ((e.get(b + '_' + a) || 0) !== c) bad++; if (c > 1) dup++; }
      let vol = 0;
      for (let t = 0; t < I.length; t += 3) { const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
        vol += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6; }
      out[t.label + ':' + x.id] = { tris: I.length / 3, unmatchedEdges: bad, dupDirectedEdges: dup, degenerate: deg, volume: +vol.toFixed(1) };
    }
    // seam check: terrain top heights along shared edge of tiles A1|A2
    const seam = {};
    const byL = Object.fromEntries(m.tiles.map((t) => [t.label, t]));
    if (byL.A1 && byL.A2) {
      const edge = (t, x) => { const P = t.meshes[0].positions; const r = []; for (let k = 0; k < P.length; k += 3) if (Math.abs(P[k] - x) < 1e-3 && P[k + 2] > 0) r.push(P[k + 1].toFixed(3) + ':' + P[k + 2].toFixed(3)); return new Set(r); };
      const a = edge(byL.A1, byL.A1.sizeMm[0]), b = edge(byL.A2, 0);
      seam.A1A2 = { a: a.size, b: b.size, same: [...a].every((v) => b.has(v)) };
    }
    return { seam, tiles: m.tiles.map((t) => t.label + ' ' + t.sizeMm.map((v) => v.toFixed(1)).join('x')), out };
  });
  console.log(JSON.stringify(res, null, 1));
  const bytes = await page.evaluate(() => Array.from(PrintAMaps.build3MF(PrintAMaps.current.tiles[0])));
  fs.writeFileSync('test/out.3mf', Buffer.from(bytes));
  console.log('3mf bytes', bytes.length);
  await browser.close();
})();
