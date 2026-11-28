const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route(/basemaps|tile\.openstreetmap|opentopomap|fonts\./, (r) => r.abort());
  await page.goto('file://' + process.cwd() + '/dist/index.html');
  await page.fill('#size', '450'); await page.dispatchEvent('#size', 'input');
  const B = () => page.evaluate(() => { const m = PrintAMaps.map; let r; m.eachLayer((l) => { if (l instanceof L.Polygon && l.options.className === 'sel-rect') r = l; }); const b = r.getBounds(); const p1 = m.latLngToContainerPoint(b.getNorthWest()), p2 = m.latLngToContainerPoint(b.getSouthEast()); return [Math.round(p1.x), Math.round(p1.y), Math.round(p2.x), Math.round(p2.y)]; });
  const off = await page.locator('#map').boundingBox();
  let b = await B(); console.log('start', b);
  // move body: drag from near center (avoid label) by +100,+50
  const cx = off.x + (b[0] + b[2]) / 2 + 40, cy = off.y + (b[1] + b[3]) / 2 + 40;
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 50, cy + 25, { steps: 5 }); await page.mouse.move(cx + 100, cy + 50, { steps: 5 }); await page.mouse.up();
  b = await B(); console.log('after move', b);
  // resize via SE handle
  const hx = off.x + b[2], hy = off.y + b[3];
  await page.mouse.move(hx, hy); await page.mouse.down(); await page.mouse.move(hx - 60, hy - 60, { steps: 6 }); await page.mouse.up();
  b = await B(); console.log('after resize', b);
  console.log('grid lines', await page.evaluate(() => { let n = 0; PrintAMaps.map.eachLayer((l) => { if (l instanceof L.Polyline && !(l instanceof L.Polygon)) n++; }); return n; }));
  console.log(await page.textContent('#selInfo'));
  // map still pans after a move
  await page.mouse.move(off.x + 60, off.y + 700); await page.mouse.down(); await page.mouse.move(off.x + 160, off.y + 700, { steps: 5 }); await page.mouse.up();
  console.log('after pan (rect should shift right with map)', await B());
  await page.screenshot({ path: 'test/drag.png' });
  await browser.close();
})();
