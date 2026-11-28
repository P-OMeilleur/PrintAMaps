// Wall DXF overlay: load a sample wall, check coverage count, fit zone, generate only covered tiles.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route(/overpass|mail\.ru/, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"elements":[]}' }));
  await page.route(/basemaps|tile\.openstreetmap|opentopomap|fonts\./, (r) => r.abort());
  await page.goto('file://' + process.cwd() + '/dist/index.html');
  await page.evaluate(() => PrintAMaps.map.setView([45.5048, -73.5872], 14));
  await page.click('#viewBtn');
  await page.fill('#size', '3000'); await page.dispatchEvent('#size', 'input');
  await page.setInputFiles('#wallFile', 'docs/samples/sample-wall.dxf');
  await page.waitForFunction(() => document.getElementById('wallInfo').textContent.length > 0);
  console.log('status:', await page.textContent('#status'));
  console.log('sel:', await page.textContent('#selInfo'));
  console.log('wall:', await page.textContent('#wallInfo'));
  await page.screenshot({ path: 'test/wall-map.png' });
  await page.click('#wallFit');
  console.log('after fit sel:', await page.textContent('#selInfo'));
  console.log('after fit wall:', await page.textContent('#wallInfo'));
  console.log('size input:', await page.inputValue('#size'));
  await page.screenshot({ path: 'test/wall-fit.png' });
  // switch units to cm: wall becomes 10x larger
  await page.selectOption('#wallUnits', 'cm');
  console.log('cm:', await page.textContent('#wallInfo'));
  await page.selectOption('#wallUnits', 'auto');
  // make the bed smaller to get more tiles and generate covered tiles only
  await page.selectOption('#bedPreset', '180x180');
  console.log('a1mini:', await page.textContent('#wallInfo'));
  await page.click('details summary'); await page.fill('#res', '2'); // coarse grid to keep the test fast
  await page.click('#genBtn');
  await page.waitForFunction(() => document.getElementById('status').dataset.kind, null, { timeout: 180000 });
  console.log('gen:', await page.textContent('#status'));
  console.log('tiles built:', await page.evaluate(() => PrintAMaps.current.tiles.map((t) => t.label).join(' ')));
  await page.screenshot({ path: 'test/wall-preview.png' });
  await browser.close();
})();
