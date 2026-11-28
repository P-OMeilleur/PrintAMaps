// Progress bar: record its values while generating 4 tiles (and while packing the ZIP), check it rises to 100% and hides.
const { chromium } = require('playwright');
const assert = (ok, msg) => { console.log((ok ? 'ok: ' : 'FAIL: ') + msg); if (!ok) process.exitCode = 1; };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('pageerror:', e.message); process.exitCode = 1; });
  await page.route(/overpass|mail\.ru/, async (r) => { await new Promise((res) => setTimeout(res, 800)); r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"elements":[]}' }); });
  await page.route(/basemaps|tile\.openstreetmap|opentopomap|fonts\./, (r) => r.abort());
  await page.goto('file://' + process.cwd() + '/dist/index.html');
  await page.evaluate(() => PrintAMaps.map.setView([45.5048, -73.5772], 15));
  await page.click('#viewBtn');
  await page.fill('#size', '450'); await page.dispatchEvent('#size', 'input');
  await page.evaluate(() => {
    window.__prog = [];
    const box = document.getElementById('progress');
    new MutationObserver(() => window.__prog.push([box.hidden, +box.getAttribute('aria-valuenow'), box.classList.contains('busy'), document.getElementById('status').textContent]))
      .observe(box, { attributes: true }); 
  });
  let shot = false;
  page.on('console', () => {});
  await page.click('#genBtn');
  // screenshot mid-way
  await page.waitForFunction(() => /Building tile 2/.test(document.getElementById('status').textContent), null, { timeout: 120000 }).catch(() => {});
  await page.locator('aside').screenshot({ path: 'test/progress-mid.png' }).then(() => { shot = true; });
  await page.waitForFunction(() => document.getElementById('status').dataset.kind, null, { timeout: 180000 });
  console.log('status:', await page.textContent('#status'));
  const p = await page.evaluate(() => window.__prog);
  const vals = p.filter((x) => !x[0]).map((x) => x[1]);
  const msgs = [...new Set(p.map((x) => x[3]))];
  console.log('values:', vals.join(' '));
  console.log('messages:', msgs.slice(0, 14).join(' | '));
  assert(vals.length > 10, 'many progress updates');
  assert(vals.every((v, i) => i === 0 || v >= vals[i - 1]), 'never goes backwards');
  assert(vals[vals.length - 1] === 100, 'ends at 100%');
  assert(p.some((x) => x[2]), 'shows the busy stripes while downloading');
  await page.waitForTimeout(1500);
  assert(await page.evaluate(() => document.getElementById('progress').hidden), 'hidden after finishing');
  // Export ZIP of tiles
  await page.evaluate(() => { window.__prog = []; });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl3mf')]);
  const v2 = (await page.evaluate(() => window.__prog)).filter((x) => !x[0]).map((x) => x[1]);
  console.log('export values:', v2.join(' '), dl.suggestedFilename());
  assert(v2.length >= 4 && v2[v2.length - 1] === 100, 'export progress reaches 100%');
  assert(shot, 'mid screenshot taken');
  await browser.close();
})();
