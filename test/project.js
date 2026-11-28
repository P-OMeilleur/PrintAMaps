// Project save / open / autosave: set up a zone + wall, save a project file, reload (autosave restore),
// start a new project, then open the saved file and check everything came back.
const { chromium } = require('playwright');
const fs = require('fs');
const assert = (ok, msg) => { if (!ok) { console.log('FAIL:', msg); process.exitCode = 1; } else console.log('ok:', msg); };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('pageerror:', e.message); process.exitCode = 1; });
  await page.route(/overpass|mail\.ru|nominatim/, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"elements":[]}' }));
  await page.route(/basemaps|tile\.openstreetmap|opentopomap|fonts\.|elevation-tiles/, (r) => r.abort());
  const url = 'file://' + process.cwd() + '/dist/index.html';
  await page.goto(url);
  await page.evaluate(() => PrintAMaps.map.setView([46.8139, -71.2080], 15));
  await page.click('#viewBtn');
  await page.fill('#size', '3000'); await page.dispatchEvent('#size', 'input');
  await page.selectOption('#bedPreset', '180x180');
  await page.fill('#angle', '12'); await page.dispatchEvent('#angle', 'input');
  await page.uncheck('#useGreen');
  await page.setInputFiles('#wallFile', 'docs/samples/sample-wall.dxf');
  await page.waitForFunction(() => document.getElementById('wallInfo').textContent.length > 0);
  await page.evaluate(() => { PrintAMaps.wall.off = [150, -80]; });
  await page.selectOption('#wallUnits', 'mm'); // triggers redraw + autosave
  await page.waitForTimeout(600);
  const snap = () => page.evaluate(() => ({
    zone: PrintAMaps.projectState().zone, wallOff: PrintAMaps.wall && PrintAMaps.wall.off, wallName: PrintAMaps.wall && PrintAMaps.wall.name,
    units: document.getElementById('wallUnits').value, bed: document.getElementById('bedW').value + 'x' + document.getElementById('bedD').value,
    size: document.getElementById('size').value, green: document.getElementById('useGreen').checked,
    sel: document.getElementById('selInfo').textContent, wallInfo: document.getElementById('wallInfo').textContent,
  }));
  const before = await snap();
  console.log('before:', JSON.stringify(before));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#projSave')]);
  const projPath = 'test/saved.printamaps.json';
  await dl.saveAs(projPath);
  console.log('saved as:', dl.suggestedFilename(), fs.statSync(projPath).size, 'bytes');
  const same = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), what);
  const cmp = (s, label) => {
    same(s.zone, before.zone, label + ': zone position, size and rotation');
    same(s.wallOff, before.wallOff, label + ': wall position');
    same([s.wallName, s.units, s.bed, s.size, s.green], [before.wallName, before.units, before.bed, before.size, before.green], label + ': wall name, units, bed, size, layers');
    same([s.sel, s.wallInfo], [before.sel, before.wallInfo], label + ': grid + covered tile count text');
  };
  // 1) Reload: autosave restores
  await page.reload();
  await page.waitForFunction(() => document.getElementById('wallInfo').textContent.length > 0);
  cmp(await snap(), 'reload');
  console.log('status after reload:', await page.textContent('#status'));
  await page.screenshot({ path: 'test/project-restored.png' });
  // 2) New: clears wall
  await page.click('#projNew');
  assert(await page.evaluate(() => !PrintAMaps.wall), 'new: wall cleared');
  await page.reload();
  assert(await page.evaluate(() => !PrintAMaps.wall), 'new + reload: still no wall');
  // 3) Open the saved file
  await page.evaluate(() => PrintAMaps.map.setView([45.5, -73.57], 13));
  await page.setInputFiles('#projFile', projPath);
  await page.waitForFunction(() => /Opened/.test(document.getElementById('status').textContent));
  cmp(await snap(), 'open');
  console.log('status after open:', await page.textContent('#status'));
  // 4) Bad file
  fs.writeFileSync('test/bad.json', '{"hello":1}');
  await page.setInputFiles('#projFile', 'test/bad.json');
  await page.waitForFunction(() => /Could not open/.test(document.getElementById('status').textContent));
  console.log('bad file:', await page.textContent('#status'));
  assert(await page.evaluate(() => !!PrintAMaps.wall), 'bad file leaves the project untouched');
  await browser.close();
  fs.unlinkSync('test/bad.json');
})();
