/* PrintAMaps: pick an area on a map, get a multi-color 3D print file.
   Everything runs in the browser. Data: OpenStreetMap (Overpass API) and
   Terrarium elevation tiles (Mapzen / AWS Open Data). */
(function () {
'use strict';

// ---------- Layer definitions ----------
const LAYERS = [
  { id: 'terrain',   name: 'Base / terrain', color: '#d9cfb8' },
  { id: 'green',     name: 'Parks & woods',  color: '#6fa86a' },
  { id: 'water',     name: 'Water',          color: '#4a8fd6' },
  { id: 'roads',     name: 'Roads',          color: '#3b3b3b' },
  { id: 'buildings', name: 'Buildings',      color: '#f2f2f2' },
];

const ROAD_WIDTH_M = {
  motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 9,
  motorway_link: 8, trunk_link: 8, primary_link: 8, secondary_link: 7, tertiary_link: 7,
  residential: 7, unclassified: 7, living_street: 6, service: 4, pedestrian: 5,
  track: 3, footway: 2, path: 2, cycleway: 2, steps: 2, bridleway: 2,
};
const MINOR_ROADS = new Set(['footway', 'path', 'cycleway', 'steps', 'bridleway', 'track', 'corridor']);
const WATERWAY_WIDTH_M = { river: 20, canal: 12, stream: 4, drain: 3, ditch: 2 };

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const $ = (id) => document.getElementById(id);

// ---------- Map ----------
const map = L.map('map', { zoomControl: true }).setView([45.5048, -73.5772], 15);
const bases = {
  'Streets (CARTO)': L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    maxZoom: 19, subdomains: 'abcd',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO' }),
  'OpenStreetMap': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }),
  'Topographic': L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxZoom: 17, subdomains: 'abc',
    attribution: '&copy; OpenStreetMap contributors, SRTM &copy; OpenTopoMap (CC-BY-SA)' }),
};
bases['OpenStreetMap'].addTo(map);
L.control.layers(bases, null, { position: 'topright' }).addTo(map);

// ---------- Selection: center, size in meters, rotation in degrees (clockwise from north) ----------
let sel = null, selPoly = null, rotHandle = null;
let drawing = false, drawStart = null;
const D2R = Math.PI / 180;
const frameK = (c) => ({ kx: Math.cos(c.lat * D2R) * 111320, ky: 110540 });
// (u, v) meters in the zone's own frame (u to the right, v up), relative to its center -> LatLng
function selToLL(S, u, v) {
  const { kx, ky } = frameK(S.c), t = -S.a * D2R;
  const x = u * Math.cos(t) - v * Math.sin(t), y = u * Math.sin(t) + v * Math.cos(t);
  return L.latLng(S.c.lat + y / ky, S.c.lng + x / kx);
}
function llToSel(S, ll) {
  const { kx, ky } = frameK(S.c), t = -S.a * D2R;
  const x = (ll.lng - S.c.lng) * kx, y = (ll.lat - S.c.lat) * ky;
  return [x * Math.cos(t) + y * Math.sin(t), -x * Math.sin(t) + y * Math.cos(t)];
}
function selCorners(S) { const w = S.w / 2, h = S.h / 2; return [selToLL(S, -w, h), selToLL(S, w, h), selToLL(S, w, -h), selToLL(S, -w, -h)]; }
function metersPerPixel() { return 40075016.7 * Math.cos(map.getCenter().lat * D2R) / Math.pow(2, map.getZoom() + 8); }
const normAngle = (a) => { a = ((a + 180) % 360 + 360) % 360 - 180; return Math.round(a * 10) / 10; };

let handles = [], moveFrom = null, moveBase = null, dragBase = null;
function setSel(S, skipHandle) {
  S.w = Math.max(S.w, 20); S.h = Math.max(S.h, 20); S.a = normAngle(S.a || 0);
  sel = S;
  const pts = selCorners(S);
  if (selPoly) selPoly.setLatLngs(pts);
  else {
    selPoly = L.polygon(pts, { color: '#e4572e', weight: 2, fillOpacity: 0.08, dashArray: '6 4', className: 'sel-rect' }).addTo(map);
    selPoly.on('mousedown', (e) => {
      if (drawing) return;
      moveFrom = e.latlng; moveBase = Object.assign({}, sel);
      map.dragging.disable();
      L.DomEvent.stop(e);
    });
  }
  syncHandles(skipHandle);
  if (document.activeElement !== $('angle')) $('angle').value = S.a;
  updateSelInfo();
}
// Kept for drawing and "use current view": an axis-aligned box.
function setSelection(bounds, keepAngle) {
  const b = L.latLngBounds(bounds), c = b.getCenter(), { kx, ky } = frameK(c);
  setSel({ c, w: (b.getEast() - b.getWest()) * kx, h: (b.getNorth() - b.getSouth()) * ky, a: keepAngle && sel ? sel.a : 0 });
}
function rotHandlePos(S) { return selToLL(S, 0, S.h / 2 + 28 * metersPerPixel()); }
function syncHandles(skip) {
  const pts = selCorners(sel);
  if (!handles.length) {
    pts.forEach((p, k) => {
      const m = L.marker(p, { draggable: true, zIndexOffset: 1000, keyboard: false, title: 'Drag to resize',
        icon: L.divIcon({ className: 'sel-handle', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(map);
      m.on('dragstart', () => { dragBase = Object.assign({}, sel); });
      m.on('drag', () => {
        const B = dragBase, w = B.w / 2, h = B.h / 2;
        const opp = [[-w, h], [w, h], [w, -h], [-w, -h]][(k + 2) % 4];
        const p = llToSel(B, m.getLatLng());
        let du = p[0] - opp[0], dv = p[1] - opp[1];
        if ($('square').checked) { const d = Math.max(Math.abs(du), Math.abs(dv)); du = Math.sign(du || 1) * d; dv = Math.sign(dv || 1) * d; }
        const c = selToLL(B, opp[0] + du / 2, opp[1] + dv / 2);
        setSel({ c, w: Math.abs(du), h: Math.abs(dv), a: B.a }, k);
      });
      m.on('dragend', () => { dragBase = null; syncHandles(); });
      handles.push(m);
    });
    rotHandle = L.marker(rotHandlePos(sel), { draggable: true, zIndexOffset: 1100, keyboard: false, title: 'Drag to rotate',
      icon: L.divIcon({ className: 'sel-rot', html: '&#x21bb;', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(map);
    rotHandle.on('drag', () => {
      const { kx, ky } = frameK(sel.c), p = rotHandle.getLatLng();
      let a = Math.atan2((p.lng - sel.c.lng) * kx, (p.lat - sel.c.lat) * ky) / D2R;
      a = Math.round(a);
      setSel(Object.assign({}, sel, { a }), 'rot');
    });
    rotHandle.on('dragend', () => syncHandles());
    return;
  }
  handles.forEach((m, k) => { if (k !== skip) m.setLatLng(pts[k]); });
  if (skip !== 'rot') rotHandle.setLatLng(rotHandlePos(sel));
}
map.on('zoomend', () => { if (sel) syncHandles(); });
map.on('mousemove', (e) => {
  if (!moveFrom) return;
  const c = L.latLng(moveBase.c.lat + e.latlng.lat - moveFrom.lat, moveBase.c.lng + e.latlng.lng - moveFrom.lng);
  setSel(Object.assign({}, moveBase, { c }));
});
const endMove = () => { if (moveFrom) { moveFrom = null; map.dragging.enable(); } };
map.on('mouseup', endMove);
document.addEventListener('pointerup', endMove);

function selectionFromView() {
  const b = map.getBounds(), c = b.getCenter(), { kx, ky } = frameK(c);
  let w = (b.getEast() - b.getWest()) * kx * 0.6, h = (b.getNorth() - b.getSouth()) * ky * 0.6;
  if (sel && sel.a) { const m = Math.min(w, h) * 0.8; w = h = m; }
  if ($('square').checked) w = h = Math.min(w, h);
  setSel({ c, w, h, a: sel ? sel.a : 0 });
}
function fmtLen(m) { return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m'; }
let gridLayer = L.layerGroup().addTo(map);
function currentLayout() {
  if (!sel) return null;
  const a = { w: sel.w, h: sel.h };
  const size = +$('size').value || 150;
  const s = size / Math.max(a.w, a.h);
  const W = a.w * s, H = a.h * s;
  return { a, W, H, lay: tileLayout(W, H, +$('bedW').value || 256, +$('bedD').value || 256, Math.max(0, +$('bedMargin').value || 0)) };
}
function drawGrid() {
  gridLayer.clearLayers();
  const c = currentLayout();
  if (!c || (c.lay.rows * c.lay.cols <= 1 && !wall)) return;
  const w = sel.w / 2, h = sel.h / 2;
  const style = { color: '#e4572e', weight: 1.5, opacity: 0.9, interactive: false };
  const cov = wall ? wallCoverage(c) : null;
  if (cov) for (let r = 0; r < c.lay.rows; r++) for (let q = 0; q < c.lay.cols; q++) {
    if (!cov.covered[r * c.lay.cols + q]) continue;
    const u0 = -w + sel.w * q / c.lay.cols, u1 = -w + sel.w * (q + 1) / c.lay.cols;
    const v1 = h - sel.h * r / c.lay.rows, v0 = h - sel.h * (r + 1) / c.lay.rows;
    L.polygon([selToLL(sel, u0, v0), selToLL(sel, u1, v0), selToLL(sel, u1, v1), selToLL(sel, u0, v1)],
      { stroke: false, fillColor: '#2a7de1', fillOpacity: 0.18, interactive: false }).addTo(gridLayer);
  }
  for (let k = 1; k < c.lay.cols; k++) { const u = -w + sel.w * k / c.lay.cols; L.polyline([selToLL(sel, u, -h), selToLL(sel, u, h)], style).addTo(gridLayer); }
  for (let k = 1; k < c.lay.rows; k++) { const v = -h + sel.h * k / c.lay.rows; L.polyline([selToLL(sel, -w, v), selToLL(sel, w, v)], style).addTo(gridLayer); }
  for (let r = 0; r < c.lay.rows; r++) for (let q = 0; q < c.lay.cols; q++) {
    const p = selToLL(sel, -w + sel.w * (q + 0.5) / c.lay.cols, h - sel.h * (r + 0.5) / c.lay.rows);
    const dim = cov && !cov.covered[r * c.lay.cols + q];
    L.marker(p, { interactive: false, icon: L.divIcon({ className: 'tile-label' + (dim ? ' tile-off' : ''), html: tileLabel(r, q), iconSize: [36, 18], iconAnchor: [18, 9] }) }).addTo(gridLayer);
  }
}
function updateSelInfo() {
  drawGrid();
  if (!sel) { $('selInfo').textContent = 'No area selected yet.'; return; }
  const c = currentLayout();
  let txt = `${fmtLen(c.a.w)} × ${fmtLen(c.a.h)}${sel.a ? `, rotated ${sel.a}°` : ''} → ${c.W.toFixed(0)} × ${c.H.toFixed(0)} mm print`;
  const n = c.lay.rows * c.lay.cols;
  txt += n > 1 ? `, split into ${c.lay.rows} × ${c.lay.cols} = ${n} tiles of ${c.lay.tw.toFixed(0)} × ${c.lay.th.toFixed(0)} mm.` : ', fits on one bed.';
  if (Math.max(c.a.w, c.a.h) > 8000) txt += ' Large area: OpenStreetMap download may be slow, consider turning off buildings.';
  $('selInfo').textContent = txt;
  drawWall(c);
  autosave();
}

// ---------- Wall outline overlay (DXF) ----------
// The wall is kept in real millimetres. It is drawn over the zone at print scale (1 mm of wall = 1 mm of print),
// aligned with the tile grid, so the highlighted tiles are the ones needed to cover it.
let wall = null; // { name, paths (raw DXF units), bbox, unitScale, off: [x, y] mm from zone center }
const wallLayer = L.layerGroup().addTo(map);
let wallHandle = null;
const UNIT_MM = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
function wallUnitScale() {
  const u = $('wallUnits').value;
  return UNIT_MM[u === 'auto' ? (wall.fileUnits || 'mm') : u];
}
function wallSizeMm() { const k = wallUnitScale(); return [(wall.bbox[2] - wall.bbox[0]) * k, (wall.bbox[3] - wall.bbox[1]) * k]; }
// wall point (DXF units) -> print mm relative to the zone center
function wallToPrint(p) {
  const k = wallUnitScale();
  return [(p[0] - (wall.bbox[0] + wall.bbox[2]) / 2) * k + wall.off[0], (p[1] - (wall.bbox[1] + wall.bbox[3]) / 2) * k + wall.off[1]];
}
function wallCoverage(c) {
  // Rasterize the wall in print mm (about 2 px per mm, capped) and test each tile for any ink.
  const W = c.W, H = c.H, ppm = Math.min(2, 3000 / Math.max(W, H));
  const cw = Math.max(1, Math.ceil(W * ppm)), ch = Math.max(1, Math.ceil(H * ppm));
  const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.setTransform(ppm, 0, 0, -ppm, cw / 2, ch / 2); // print mm from zone center -> px, y up
  g.fillStyle = '#000'; g.strokeStyle = '#000'; g.lineWidth = Math.max(1 / ppm, 1);
  let outside = false;
  // All closed outlines go in one path with even-odd fill, so an outline inside another (a window) is a hole.
  const trace = (path) => path.pts.forEach((p, k) => {
    const q = wallToPrint(p);
    if (Math.abs(q[0]) > W / 2 + 0.5 || Math.abs(q[1]) > H / 2 + 0.5) outside = true;
    k ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]);
  });
  g.beginPath();
  for (const path of wall.paths) if (path.closed) { trace(path); g.closePath(); }
  g.fill('evenodd');
  g.stroke();
  for (const path of wall.paths) if (!path.closed) { g.beginPath(); trace(path); g.stroke(); }
  const d = g.getImageData(0, 0, cw, ch).data;
  const { rows, cols } = c.lay;
  const covered = new Uint8Array(rows * cols);
  for (let py = 0; py < ch; py++) {
    const r = Math.min(rows - 1, Math.floor(py / ch * rows));
    for (let px = 0; px < cw; px++) if (d[(py * cw + px) * 4 + 3] > 20) covered[r * cols + Math.min(cols - 1, Math.floor(px / cw * cols))] = 1;
  }
  let n = 0; for (const v of covered) n += v;
  return { covered, n, outside };
}
function drawWall(c) {
  wallLayer.clearLayers();
  if (!wall || !sel || !c) { if (wallHandle) { map.removeLayer(wallHandle); wallHandle = null; } return; }
  const s = c.W / sel.w; // print mm per map meter
  const toLL = (q) => selToLL(sel, q[0] / s, q[1] / s);
  const rings = wall.paths.filter((p) => p.closed).map((p) => p.pts.map((q) => toLL(wallToPrint(q))));
  if (rings.length) L.polygon(rings, { color: '#2a7de1', weight: 2, fillOpacity: 0.15, interactive: false }).addTo(wallLayer);
  for (const path of wall.paths) if (!path.closed) L.polyline(path.pts.map((q) => toLL(wallToPrint(q))), { color: '#2a7de1', weight: 2, interactive: false }).addTo(wallLayer);
  const center = toLL(wall.off);
  if (!wallHandle) {
    wallHandle = L.marker(center, { draggable: true, zIndexOffset: 1200, keyboard: false, title: 'Drag to move the wall',
      icon: L.divIcon({ className: 'wall-handle', html: '&#x2725;', iconSize: [24, 24], iconAnchor: [12, 12] }) }).addTo(map);
    wallHandle.on('drag', () => {
      const cc = currentLayout(); if (!cc) return;
      const ss = cc.W / sel.w, uv = llToSel(sel, wallHandle.getLatLng());
      wall.off = [uv[0] * ss, uv[1] * ss];
      wallDragging = true; updateSelInfo(); wallDragging = false;
    });
  } else if (!wallDragging) wallHandle.setLatLng(center);
  const cov = wallCoverage(c);
  const [ww, wh] = wallSizeMm();
  const n = c.lay.rows * c.lay.cols;
  let txt = `Wall: ${(ww / 1000).toFixed(2)} × ${(wh / 1000).toFixed(2)} m. It covers ${cov.n} of ${n} tile${n > 1 ? 's' : ''}`;
  if (n > 1) txt += ` (${c.lay.tw.toFixed(0)} × ${c.lay.th.toFixed(0)} mm each)`;
  txt += '.';
  if (cov.outside) txt += ' Part of the wall is outside the zone: click "Fit zone to wall" or make the total size bigger.';
  $('wallInfo').textContent = txt;
  $('wallInfo').dataset.kind = cov.outside ? 'warn' : '';
}
let wallDragging = false;
// Load a wall from DXF text. opts (used when reopening a project): { units, off, quiet }
function loadWallText(text, name, opts) {
  opts = opts || {};
  const res = parseDXF(String(text));
  if (!res.paths.length) throw new Error('No lines, polylines, arcs or circles were found in this DXF.');
  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of res.paths) for (const q of p.pts) { bbox[0] = Math.min(bbox[0], q[0]); bbox[1] = Math.min(bbox[1], q[1]); bbox[2] = Math.max(bbox[2], q[0]); bbox[3] = Math.max(bbox[3], q[1]); }
  wall = { name, text: String(text), paths: res.paths, bbox, fileUnits: res.units, off: opts.off ? [+opts.off[0] || 0, +opts.off[1] || 0] : [0, 0] };
  $('wallUnitsAuto').textContent = `From file (${res.units || 'not set, using mm'})`;
  $('wallUnits').value = opts.units && UNIT_MM[opts.units] ? opts.units : 'auto';
  $('wallTools').hidden = false;
  if (!opts.quiet) updateSelInfo();
  return res;
}
function loadWallFile(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const res = loadWallText(rd.result, file.name);
      const skipped = Object.entries(res.skipped).filter(([t]) => !['TEXT', 'MTEXT', 'DIMENSION', 'HATCH', 'POINT', 'SOLID', 'VIEWPORT', 'LEADER', 'MLEADER'].includes(t));
      setStatus(`Loaded ${file.name}: ${res.paths.length} outlines.` + (skipped.length ? ` Skipped: ${skipped.map(([t, k]) => k + ' ' + t).join(', ')}.` : ''), 'ok');
    } catch (e) {
      setStatus('Could not read that DXF: ' + e.message + ' Save it as an ASCII DXF and try again.', 'warn');
    }
  };
  rd.readAsText(file);
}
$('wallFile').addEventListener('change', () => { const f = $('wallFile').files[0]; if (f) loadWallFile(f); $('wallFile').value = ''; });
$('wallUnits').addEventListener('change', updateSelInfo);
$('wallCenter').addEventListener('click', () => { if (wall) { wall.off = [0, 0]; updateSelInfo(); } });
$('wallFit').addEventListener('click', () => {
  // Resize the zone to the wall, keeping the print scale, so the tiles cover exactly the wall's bounding box.
  const c = currentLayout(); if (!wall || !c) return;
  const s = c.W / sel.w, [ww, wh] = wallSizeMm();
  const center = selToLL(sel, wall.off[0] / s, wall.off[1] / s);
  $('size').value = Math.ceil(Math.max(ww, wh));
  wall.off = [0, 0];
  setSel(Object.assign({}, sel, { c: center, w: ww / s, h: wh / s }));
});
$('wallRemove').addEventListener('click', () => { wall = null; $('wallTools').hidden = true; $('wallInfo').textContent = ''; updateSelInfo(); });

const mapEl = $('map');
function startDraw() {
  drawing = true;
  map.dragging.disable();
  mapEl.classList.add('drawing');
  $('drawBtn').classList.add('active');
  $('drawBtn').textContent = 'Drag on the map…';
}
function endDraw() {
  drawing = false; drawStart = null;
  map.dragging.enable();
  mapEl.classList.remove('drawing');
  $('drawBtn').classList.remove('active');
  $('drawBtn').textContent = 'Draw area';
}
function squareBounds(a, b) {
  if (!$('square').checked) return L.latLngBounds(a, b);
  const cos = Math.cos(a.lat * Math.PI / 180);
  const dy = b.lat - a.lat, dx = (b.lng - a.lng) * cos;
  const d = Math.max(Math.abs(dy), Math.abs(dx));
  return L.latLngBounds(a, [a.lat + Math.sign(dy || 1) * d, a.lng + Math.sign(dx || 1) * d / cos]);
}
mapEl.addEventListener('pointerdown', (e) => {
  if (!drawing || e.button !== 0) return;
  if (e.target.closest('.leaflet-control')) return;
  drawStart = map.mouseEventToLatLng(e);
  mapEl.setPointerCapture(e.pointerId);
  e.preventDefault(); e.stopPropagation();
}, true);
mapEl.addEventListener('pointermove', (e) => {
  if (!drawing || !drawStart) return;
  setSelection(squareBounds(drawStart, map.mouseEventToLatLng(e)));
}, true);
mapEl.addEventListener('pointerup', (e) => {
  if (!drawing || !drawStart) return;
  const end = map.mouseEventToLatLng(e);
  const b = squareBounds(drawStart, end);
  if (map.latLngToContainerPoint(drawStart).distanceTo(map.latLngToContainerPoint(end)) > 8) setSelection(b);
  endDraw();
}, true);

$('drawBtn').addEventListener('click', () => (drawing ? endDraw() : startDraw()));
$('viewBtn').addEventListener('click', selectionFromView);
$('size').addEventListener('input', updateSelInfo);
$('angle').addEventListener('input', () => { if (sel && $('angle').value !== '') setSel(Object.assign({}, sel, { a: +$('angle').value || 0 })); });
$('angle').addEventListener('change', () => { if (sel) $('angle').value = sel.a; });
$('rotReset').addEventListener('click', () => { if (sel) setSel(Object.assign({}, sel, { a: 0 })); });
['bedW', 'bedD', 'bedMargin'].forEach((id) => $(id).addEventListener('input', () => { $('bedPreset').value = ''; updateSelInfo(); }));
$('bedPreset').addEventListener('change', () => {
  const v = $('bedPreset').value; if (!v) return;
  const [w, d] = v.split('x'); $('bedW').value = w; $('bedD').value = d; updateSelInfo();
});
$('fitBed').addEventListener('click', () => {
  const c = currentLayout(); if (!c) return;
  const uw = (+$('bedW').value || 256) - 2 * Math.max(0, +$('bedMargin').value || 0), ud = (+$('bedD').value || 256) - 2 * Math.max(0, +$('bedMargin').value || 0);
  const k = Math.min(uw / c.W, ud / c.H);
  $('size').value = Math.floor(Math.max(c.W, c.H) * k); updateSelInfo();
});
$('square').addEventListener('change', () => { if (sel && $('square').checked) { const m = Math.max(sel.w, sel.h); setSel(Object.assign({}, sel, { w: m, h: m })); } });

// Place search (Nominatim)
$('searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('searchInput').value.trim();
  if (!q) return;
  try {
    setStatus('Searching for “' + q + '”…');
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q));
    const j = await r.json();
    if (!j.length) { setStatus('No place found for “' + q + '”.', 'warn'); return; }
    const bb = j[0].boundingbox.map(Number);
    map.fitBounds([[bb[0], bb[2]], [bb[1], bb[3]]], { maxZoom: 16 });
    setStatus('Moved to ' + j[0].display_name.split(',').slice(0, 2).join(',') + '. Draw an area or use the current view.');
  } catch (err) {
    setStatus('Place search failed: ' + err.message, 'warn');
  }
});

// ---------- Status ----------
function setStatus(msg, kind) {
  const el = $('status');
  el.textContent = msg;
  el.dataset.kind = kind || '';
}
const tick = () => new Promise((r) => setTimeout(r, 0));
// Progress bar under the Generate button. frac in 0..1; busy = waiting on the network (animated stripes).
function setProgress(frac, msg, busy) {
  const box = $('progress');
  if (frac == null) { box.hidden = true; return; }
  const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
  box.hidden = false;
  box.classList.toggle('busy', !!busy);
  $('progressFill').style.width = pct + '%';
  $('progressPct').textContent = pct + '%';
  box.setAttribute('aria-valuenow', pct);
  if (msg) setStatus(msg);
}

// ---------- Elevation (Terrarium tiles) ----------
function lon2tx(lon, z) { return (lon + 180) / 360 * Math.pow(2, z); }
function lat2ty(lat, z) {
  const r = lat * Math.PI / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z);
}
// ---------- Saved map data (IndexedDB) ----------
// Elevation tiles never change, so they are kept until the cache is cleared (oldest dropped past ELEV_MAX).
// OpenStreetMap answers are kept for OSM_MAX_DAYS and reused for any zone inside an earlier, slightly larger download.
const ELEV_MAX = 4000, OSM_MAX = 60, OSM_MAX_DAYS = 30, OSM_PAD = 0.1;
let cacheDbP = null;
function cacheDB() {
  if (!cacheDbP) cacheDbP = new Promise((res) => {
    try {
      const rq = indexedDB.open('printamaps-cache', 1);
      // elev: PNG bytes by "z/x/y" (index t = when saved). osm: small records describing each download; osmdata: the download itself.
      rq.onupgradeneeded = () => {
        const db = rq.result;
        db.createObjectStore('elev').createIndex('t', 't');
        db.createObjectStore('osm', { keyPath: 'id', autoIncrement: true });
        db.createObjectStore('osmdata');
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = rq.onblocked = () => res(null);
    } catch (e) { res(null); }
  });
  return cacheDbP;
}
// Run one request in a transaction; resolves to its result, or undefined if storage is unavailable.
async function idb(store, mode, fn) {
  const db = await cacheDB(); if (!db) return undefined;
  return new Promise((res) => {
    try {
      const tx = db.transaction(store, mode), rq = fn(tx.objectStore(store));
      tx.oncomplete = () => res(rq ? rq.result : undefined);
      tx.onerror = tx.onabort = () => res(undefined);
    } catch (e) { res(undefined); }
  });
}
const cacheStats = { elevHit: 0, elevNet: 0, osm: '' };
async function cacheSummary() {
  const [elev, osm] = await Promise.all([idb('elev', 'readonly', (st) => st.count()), idb('osm', 'readonly', (st) => st.getAll())]);
  if (elev === undefined || !osm) return null;
  let bytes = osm.reduce((a, o) => a + (o.size || 0), 0) + elev * 60000;
  try { const est = await navigator.storage.estimate(); if (est && est.usage) bytes = est.usage; } catch (e) { /* keep the guess */ }
  return { elev, osm: osm.filter((o) => o.t > 0).length, bytes };
}
async function showCacheInfo() {
  const c = await cacheSummary();
  if (!c) { $('cacheInfo').textContent = 'Map data can\'t be saved in this browser, so it is downloaded each time.'; $('cacheClear').hidden = true; return; }
  $('cacheClear').hidden = !(c.elev || c.osm);
  $('cacheInfo').textContent = c.elev || c.osm
    ? `Saved map data: ${c.osm} OpenStreetMap area${c.osm === 1 ? '' : 's'} and ${c.elev} elevation tile${c.elev === 1 ? '' : 's'} (${(c.bytes / 1048576).toFixed(1)} MB). Generating the same area again reuses it.`
    : 'Downloaded map data is saved in this browser, so generating the same area again is faster.';
}
async function pruneCache() {
  const n = await idb('elev', 'readonly', (st) => st.count());
  if (n > ELEV_MAX) {
    // Oldest first through the "t" index; only keys are read.
    const old = await idb('elev', 'readonly', (st) => st.index('t').getAllKeys(null, n - ELEV_MAX));
    if (old) await idb('elev', 'readwrite', (st) => { old.forEach((k) => st.delete(k)); return null; });
  }
  const osm = await idb('osm', 'readonly', (st) => st.getAll());
  if (osm) {
    const cut = Date.now() - OSM_MAX_DAYS * 864e5;
    const drop = osm.filter((o) => o.t > 0 && o.t < cut).concat(osm.filter((o) => o.t >= cut).sort((a, b2) => b2.t - a.t).slice(OSM_MAX));
    for (const o of drop) {
      await idb('osm', 'readwrite', (st) => st.delete(o.id));
      await idb('osmdata', 'readwrite', (st) => st.delete(o.id));
    }
  }
}
function decodeTerrarium(d) {
  const out = new Float32Array(256 * 256);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
  return out;
}

async function loadTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  const hit = await idb('elev', 'readonly', (st) => st.get(key));
  let buf = hit && hit.buf;
  if (buf) cacheStats.elevHit++;
  else {
    const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('elevation tile ' + r.status);
    buf = await r.arrayBuffer();
    cacheStats.elevNet++;
    idb('elev', 'readwrite', (st) => st.put({ buf, t: Date.now() }, key));
  }
  const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }));
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  return decodeTerrarium(ctx.getImageData(0, 0, 256, 256).data);
}
async function buildElevationSampler(b, cellMeters, onProgress) {
  const latc = (b.n + b.s) / 2;
  let z = Math.ceil(Math.log2(156543.03 * Math.cos(latc * Math.PI / 180) / Math.max(cellMeters, 1)));
  z = Math.max(1, Math.min(15, z));
  let x0, x1, y0, y1;
  for (;;) {
    x0 = Math.floor(lon2tx(b.w, z)); x1 = Math.floor(lon2tx(b.e, z));
    y0 = Math.floor(lat2ty(b.n, z)); y1 = Math.floor(lat2ty(b.s, z));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 36 || z <= 1) break;
    z--;
  }
  const W = (x1 - x0 + 1) * 256, H = (y1 - y0 + 1) * 256;
  const grid = new Float32Array(W * H);
  const jobs = [], nJobs = (x1 - x0 + 1) * (y1 - y0 + 1);
  let done = 0;
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
    jobs.push(loadTile(z, tx, ty).then((t) => {
      const ox = (tx - x0) * 256, oy = (ty - y0) * 256;
      for (let r = 0; r < 256; r++) grid.set(t.subarray(r * 256, r * 256 + 256), (oy + r) * W + ox);
      if (onProgress) onProgress(++done, nJobs);
    }));
  }
  await Promise.all(jobs);
  return function (lat, lon) {
    const px = (lon2tx(lon, z) - x0) * 256 - 0.5, py = (lat2ty(lat, z) - y0) * 256 - 0.5;
    const ix = Math.max(0, Math.min(W - 2, Math.floor(px))), iy = Math.max(0, Math.min(H - 2, Math.floor(py)));
    const fx = Math.max(0, Math.min(1, px - ix)), fy = Math.max(0, Math.min(1, py - iy));
    const a = grid[iy * W + ix], b2 = grid[iy * W + ix + 1], c = grid[(iy + 1) * W + ix], d = grid[(iy + 1) * W + ix + 1];
    return (a * (1 - fx) + b2 * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
}

// ---------- OpenStreetMap (Overpass) ----------
function overpassQuery(b, opts) {
  const bb = `${b.s},${b.w},${b.n},${b.e}`;
  const parts = [];
  if (opts.buildings) parts.push(`way["building"](${bb});`, `relation["building"]["type"="multipolygon"](${bb});`);
  if (opts.roads) parts.push(`way["highway"]["area"!="yes"](${bb});`);
  if (opts.water) parts.push(
    `way["natural"="water"](${bb});`, `relation["natural"="water"](${bb});`,
    `way["waterway"~"^(river|canal|stream|riverbank|dock)$"](${bb});`, `relation["waterway"="riverbank"](${bb});`,
    `way["landuse"~"^(reservoir|basin)$"](${bb});`);
  if (opts.green) parts.push(
    `way["leisure"~"^(park|garden|golf_course|nature_reserve|pitch)$"](${bb});`, `relation["leisure"="park"](${bb});`,
    `way["landuse"~"^(grass|forest|meadow|recreation_ground|village_green|cemetery)$"](${bb});`,
    `way["natural"~"^(wood|scrub|grassland)$"](${bb});`, `relation["landuse"="forest"](${bb});`, `relation["natural"="wood"](${bb});`);
  return `[out:json][timeout:90];(${parts.join('')});out geom;`;
}
const OSM_LAYERS = ['buildings', 'roads', 'water', 'green'];
async function fetchOSM(b, opts) {
  cacheStats.osm = '';
  if (!opts.buildings && !opts.roads && !opts.water && !opts.green) return { elements: [] };
  // Reuse a saved download that covers this zone and has at least the layers asked for.
  const saved = await idb('osm', 'readonly', (st) => st.getAll());
  if (saved) {
    const cut = Date.now() - OSM_MAX_DAYS * 864e5;
    const hit = saved.filter((o) => o.t >= cut && o.b.s <= b.s && o.b.w <= b.w && o.b.n >= b.n && o.b.e >= b.e && OSM_LAYERS.every((k) => !opts[k] || o.layers[k]))
      .sort((a, b2) => b2.t - a.t)[0];
    const data = hit && await idb('osmdata', 'readonly', (st) => st.get(hit.id));
    if (data) {
      const days = Math.floor((Date.now() - hit.t) / 864e5);
      cacheStats.osm = days < 1 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
      return data;
    }
  }
  // Download a slightly larger box, so moving or resizing the zone a little can reuse it next time.
  const pw = (b.e - b.w) * OSM_PAD, ph = (b.n - b.s) * OSM_PAD;
  const bp = { s: b.s - ph, w: b.w - pw, n: b.n + ph, e: b.e + pw };
  const body = 'data=' + encodeURIComponent(overpassQuery(bp, opts));
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const text = await r.text();
      const data = JSON.parse(text);
      const layers = {}; OSM_LAYERS.forEach((k) => { layers[k] = !!opts[k]; });
      if (!data.remark || !/error|timed out/i.test(data.remark)) {
        // Save the data first and only then mark its record as usable (t > 0), so a record never points to missing data.
        idb('osm', 'readwrite', (st) => st.add({ b: bp, layers, t: 0, size: text.length })).then(async (id) => {
          if (id === undefined) return;
          const ok = await idb('osmdata', 'readwrite', (st) => st.put(data, id));
          if (ok === undefined) { idb('osm', 'readwrite', (st) => st.delete(id)); return; }
          idb('osm', 'readwrite', (st) => st.put({ id, b: bp, layers, t: Date.now(), size: text.length }));
        });
      }
      return data;
    } catch (e) { lastErr = e; }
  }
  throw new Error('OpenStreetMap download failed (' + (lastErr && lastErr.message) + '). Try a smaller area or try again in a minute.');
}

// Join way segments (from multipolygon members) into closed rings.
function joinRings(segs) {
  const rings = [];
  const pool = segs.filter((s) => s.length >= 2).map((s) => s.slice());
  const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
  while (pool.length) {
    let ring = pool.shift();
    let guard = 0;
    while (!same(ring[0], ring[ring.length - 1]) && guard++ < 10000) {
      const end = ring[ring.length - 1];
      let found = -1, rev = false;
      for (let i = 0; i < pool.length; i++) {
        if (same(pool[i][0], end)) { found = i; break; }
        if (same(pool[i][pool[i].length - 1], end)) { found = i; rev = true; break; }
      }
      if (found < 0) break;
      let s = pool.splice(found, 1)[0];
      if (rev) s = s.reverse();
      ring = ring.concat(s.slice(1));
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}
const geomToLL = (g) => g.map((p) => [p.lon, p.lat]);
function isClosed(g) { return g.length >= 4 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon; }

function buildingHeightM(tags) {
  const parse = (v) => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
  let h = tags.height != null ? parse(tags.height) : null;
  if (h == null && tags['building:levels'] != null) {
    const lv = parse(tags['building:levels']);
    if (lv != null) h = lv * 3.2 + (tags['roof:levels'] ? parse(tags['roof:levels']) * 2 : 0);
  }
  if (h == null) h = tags.building === 'house' || tags.building === 'garage' || tags.building === 'shed' ? 6 : 10;
  return Math.max(2, Math.min(h, 600));
}

function classify(osm, opts) {
  const out = { buildings: [], roads: [], waterPolys: [], waterLines: [], green: [] };
  for (const el of osm.elements || []) {
    const t = el.tags || {};
    let polys = null; // array of polygons, each [outerRing, ...holes] in [lon,lat]
    if (el.type === 'way' && el.geometry) {
      if (isClosed(el.geometry)) polys = [[geomToLL(el.geometry)]];
    } else if (el.type === 'relation' && el.members) {
      const outer = joinRings(el.members.filter((m) => m.role !== 'inner' && m.geometry).map((m) => geomToLL(m.geometry)));
      const inner = joinRings(el.members.filter((m) => m.role === 'inner' && m.geometry).map((m) => geomToLL(m.geometry)));
      polys = outer.map((o) => [o].concat(inner.filter((r) => pointInRing(r[0], o))));
    }
    if (t.building && t.building !== 'no' && opts.buildings) {
      if (polys) for (const p of polys) out.buildings.push({ rings: p, h: buildingHeightM(t) });
    } else if (t.highway && opts.roads) {
      if (el.type === 'way' && el.geometry && !(opts.skipMinor && MINOR_ROADS.has(t.highway))) {
        const w = ROAD_WIDTH_M[t.highway];
        if (w) out.roads.push({ line: geomToLL(el.geometry), w });
      }
    } else if (opts.water && (t.natural === 'water' || t.waterway === 'riverbank' || t.waterway === 'dock' || t.landuse === 'reservoir' || t.landuse === 'basin')) {
      if (polys) out.waterPolys.push(...polys);
    } else if (opts.water && t.waterway && WATERWAY_WIDTH_M[t.waterway]) {
      if (el.geometry) out.waterLines.push({ line: geomToLL(el.geometry), w: WATERWAY_WIDTH_M[t.waterway] });
    } else if (opts.green && polys) {
      out.green.push(...polys);
    }
  }
  return out;
}
function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

// ---------- Mesh helpers ----------
class Mesh {
  constructor(id, name, color) { this.id = id; this.name = name; this.color = color; this.pos = []; this.idx = []; }
  v(x, y, z) { this.pos.push(x, y, z); return this.pos.length / 3 - 1; }
  t(a, b, c) { this.idx.push(a, b, c); }
  get triCount() { return (this.indices || this.idx).length / 3; }
  finalize() { this.positions = new Float32Array(this.pos); this.indices = new Uint32Array(this.idx); this.pos = this.idx = null; return this; }
}

// Solid block from the grid mask: top follows zTop(i,j), bottom follows zBot(i,j).
// Built cell by cell with shared corner vertices so the result is watertight.
function maskMesh(mesh, mask, nx, ny, cx, cy, zTop, zBot) {
  const T = new Int32Array((nx + 1) * (ny + 1)).fill(-1);
  const B = new Int32Array((nx + 1) * (ny + 1)).fill(-1);
  const vt = (i, j) => { const k = j * (nx + 1) + i; if (T[k] < 0) T[k] = mesh.v(i * cx, j * cy, zTop[k]); return T[k]; };
  const vb = (i, j) => { const k = j * (nx + 1) + i; if (B[k] < 0) B[k] = mesh.v(i * cx, j * cy, zBot[k]); return B[k]; };
  const on = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && mask[j * nx + i];
  const wall = (pi, pj, qi, qj) => {
    const bp = vb(pi, pj), bq = vb(qi, qj), tq = vt(qi, qj), tp = vt(pi, pj);
    mesh.t(bp, bq, tq); mesh.t(bp, tq, tp);
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!mask[j * nx + i]) continue;
    const t00 = vt(i, j), t10 = vt(i + 1, j), t11 = vt(i + 1, j + 1), t01 = vt(i, j + 1);
    mesh.t(t00, t10, t11); mesh.t(t00, t11, t01);
    const b00 = vb(i, j), b10 = vb(i + 1, j), b11 = vb(i + 1, j + 1), b01 = vb(i, j + 1);
    mesh.t(b00, b11, b10); mesh.t(b00, b01, b11);
    if (!on(i, j - 1)) wall(i, j, i + 1, j);
    if (!on(i + 1, j)) wall(i + 1, j, i + 1, j + 1);
    if (!on(i, j + 1)) wall(i + 1, j + 1, i, j + 1);
    if (!on(i - 1, j)) wall(i, j + 1, i, j);
  }
}

// Smooth version of maskMesh: marching squares on a per-vertex field (inside where f > 0).
// Outlines cut through cells at interpolated points instead of following cell edges.
// Edge points are keyed by grid edge, so neighbouring cells share them and the mesh stays watertight.
function contourMesh(mesh, f, nx, ny, cx, cy, zTop, zBot) {
  const W1 = nx + 1;
  const cache = new Map();
  const vert = (key, x, y, zt, zb) => {
    let e = cache.get(key);
    if (!e) { e = [mesh.v(x, y, zt), mesh.v(x, y, zb)]; cache.set(key, e); }
    return e;
  };
  const corner = (i, j) => { const k = j * W1 + i; return vert(k, i * cx, j * cy, zTop[k], zBot[k]); };
  // edge point between grid vertices (i0,j0) and (i1,j1); key unique per grid edge
  const edgePt = (i0, j0, i1, j1) => {
    const ka = j0 * W1 + i0, kb = j1 * W1 + i1;
    const lo = Math.min(ka, kb), hi = Math.max(ka, kb);
    const key = -1 - (lo * 2 + (hi - lo === 1 ? 0 : 1));
    let e = cache.get(key);
    if (e) return e;
    const fa = f[lo], fb = f[hi];
    let t = fa / (fa - fb); t = Math.max(0.05, Math.min(0.95, t));
    const il = lo % W1, jl = (lo - il) / W1, ih = hi % W1, jh = (hi - ih) / W1;
    e = [mesh.v((il + (ih - il) * t) * cx, (jl + (jh - jl) * t) * cy, zTop[lo] + (zTop[hi] - zTop[lo]) * t),
         mesh.v((il + (ih - il) * t) * cx, (jl + (jh - jl) * t) * cy, zBot[lo] + (zBot[hi] - zBot[lo]) * t)];
    cache.set(key, e);
    return e;
  };
  const CI = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const poly = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const ins = CI.map(([a, b]) => f[(j + b) * W1 + i + a] > 0);
    if (!ins[0] && !ins[1] && !ins[2] && !ins[3]) continue;
    poly.length = 0;
    for (let k = 0; k < 4; k++) {
      const A = CI[k], B = CI[(k + 1) % 4];
      if (ins[k]) poly.push({ v: corner(i + A[0], j + A[1]), c: true, step: k });
      if (ins[k] !== ins[(k + 1) % 4]) poly.push({ v: edgePt(i + A[0], j + A[1], i + B[0], j + B[1]), c: false, step: k });
    }
    const n = poly.length;
    if (!poly[0].c) poly.push(poly.shift()); // saddle case below expects to start on a corner
    // top and bottom faces
    if (n === 6) {
      // saddle: c, p, p, c, p, p -> two corner triangles plus a middle quad
      const t = poly.map((q) => q.v[0]), b = poly.map((q) => q.v[1]);
      const tris = [[0, 1, 5], [2, 3, 4], [1, 2, 4], [1, 4, 5]];
      for (const [a, b2, c] of tris) { mesh.t(t[a], t[b2], t[c]); mesh.t(b[a], b[c], b[b2]); }
    } else {
      for (let k = 1; k < n - 1; k++) {
        mesh.t(poly[0].v[0], poly[k].v[0], poly[k + 1].v[0]);
        mesh.t(poly[0].v[1], poly[k + 1].v[1], poly[k].v[1]);
      }
    }
    // walls: across-cell contour segments, plus grid-border segments
    for (let k = 0; k < n; k++) {
      const X = poly[k], Y = poly[(k + 1) % n];
      let wall;
      if (!X.c && !Y.c) wall = true;
      else {
        const e = Y.c ? (Y.step + 3) % 4 : Y.step;
        wall = (e === 0 && j === 0) || (e === 1 && i === nx - 1) || (e === 2 && j === ny - 1) || (e === 3 && i === 0);
      }
      if (wall) { mesh.t(X.v[1], Y.v[1], Y.v[0]); mesh.t(X.v[1], Y.v[0], X.v[0]); }
    }
  }
}

// Terrain: full grid top, flat bottom at z=0 (fan), perimeter walls.
function terrainMesh(mesh, nx, ny, cx, cy, zTop) {
  const T = new Int32Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) T[j * (nx + 1) + i] = mesh.v(i * cx, j * cy, zTop[j * (nx + 1) + i]);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = T[j * (nx + 1) + i], b = T[j * (nx + 1) + i + 1], c = T[(j + 1) * (nx + 1) + i + 1], d = T[(j + 1) * (nx + 1) + i];
    mesh.t(a, b, c); mesh.t(a, c, d);
  }
  const per = [];
  for (let i = 0; i < nx; i++) per.push([i, 0]);
  for (let j = 0; j < ny; j++) per.push([nx, j]);
  for (let i = nx; i > 0; i--) per.push([i, ny]);
  for (let j = ny; j > 0; j--) per.push([0, j]);
  const bot = per.map(([i, j]) => mesh.v(i * cx, j * cy, 0));
  const top = per.map(([i, j]) => T[j * (nx + 1) + i]);
  const center = mesh.v(nx * cx / 2, ny * cy / 2, 0);
  const n = per.length;
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n;
    mesh.t(bot[k], bot[k2], top[k2]); mesh.t(bot[k], top[k2], top[k]);
    mesh.t(center, bot[k2], bot[k]);
  }
}

function signedArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; }
// Clip ring to rectangle [0,W]x[0,H] (Sutherland-Hodgman).
function clipRing(ring, X0, Y0, W, H) {
  const edges = [
    (p) => p[0] >= X0, (p) => p[0] <= W, (p) => p[1] >= Y0, (p) => p[1] <= H,
  ];
  const inter = [
    (a, b) => { const t = (X0 - a[0]) / (b[0] - a[0]); return [X0, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (W - a[0]) / (b[0] - a[0]); return [W, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (Y0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), Y0]; },
    (a, b) => { const t = (H - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), H]; },
  ];
  let pts = ring;
  for (let e = 0; e < 4 && pts.length; e++) {
    const inp = pts; pts = [];
    for (let i = 0; i < inp.length; i++) {
      const cur = inp[i], prev = inp[(i + inp.length - 1) % inp.length];
      const ci = edges[e](cur), pi = edges[e](prev);
      if (ci) { if (!pi) pts.push(inter[e](prev, cur)); pts.push(cur); }
      else if (pi) pts.push(inter[e](prev, cur));
    }
  }
  return pts;
}
function cleanRing(r) {
  const out = [];
  for (const p of r) { const q = out[out.length - 1]; if (!q || Math.abs(q[0] - p[0]) > 1e-4 || Math.abs(q[1] - p[1]) > 1e-4) out.push(p); }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) < 1e-4 && Math.abs(out[0][1] - out[out.length - 1][1]) < 1e-4) out.pop();
  return out;
}

function extrudePolygon(mesh, rings, zb, zt) {
  // rings: [outer, ...holes] in mm, unclosed. Outer CCW, holes CW.
  rings = rings.map((r, k) => { const a = signedArea(r); return (k === 0) === (a > 0) ? r : r.slice().reverse(); });
  const flat = [], holes = [];
  for (let k = 0; k < rings.length; k++) {
    if (k) holes.push(flat.length / 2);
    for (const p of rings[k]) flat.push(p[0], p[1]);
  }
  const tris = earcut(flat, holes, 2);
  if (!tris.length) return false;
  const n = flat.length / 2;
  const bi = [], ti = [];
  for (let k = 0; k < n; k++) { bi.push(mesh.v(flat[2 * k], flat[2 * k + 1], zb)); ti.push(mesh.v(flat[2 * k], flat[2 * k + 1], zt)); }
  for (let k = 0; k < tris.length; k += 3) {
    let a = tris[k], b = tris[k + 1], c = tris[k + 2];
    const cr = (flat[2 * b] - flat[2 * a]) * (flat[2 * c + 1] - flat[2 * a + 1]) - (flat[2 * b + 1] - flat[2 * a + 1]) * (flat[2 * c] - flat[2 * a]);
    if (cr < 0) { const t = b; b = c; c = t; }
    mesh.t(ti[a], ti[b], ti[c]);
    mesh.t(bi[a], bi[c], bi[b]);
  }
  let off = 0;
  for (const r of rings) {
    for (let k = 0; k < r.length; k++) {
      const p = off + k, q = off + (k + 1) % r.length;
      mesh.t(bi[p], bi[q], ti[q]); mesh.t(bi[p], ti[q], ti[p]);
    }
    off += r.length;
  }
  return true;
}

// ---------- Generation ----------
async function generate() {
  if (!sel) selectionFromView();
  const S = Object.assign({}, sel);
  const cs = selCorners(S);
  const b = { s: Math.min(...cs.map((p) => p.lat)), n: Math.max(...cs.map((p) => p.lat)), w: Math.min(...cs.map((p) => p.lng)), e: Math.max(...cs.map((p) => p.lng)) };
  const opts = {
    size: +$('size').value || 150,
    base: +$('baseH').value || 2,
    exag: +$('exag').value,
    res: Math.max(0.2, +$('res').value || 0.5),
    bScale: +$('bScale').value || 1,
    bMin: +$('bMin').value || 0,
    layerH: +$('layerH').value || 0.6,
    roadMin: +$('roadMin').value || 0.6,
    buildings: $('useBuildings').checked, roads: $('useRoads').checked,
    water: $('useWater').checked, green: $('useGreen').checked,
    skipMinor: !$('useMinor').checked,
    bedW: +$('bedW').value || 256, bedD: +$('bedD').value || 256, margin: Math.max(0, +$('bedMargin').value || 0),
  };
  const { kx, ky } = frameK(S.c);
  const wM = S.w, hM = S.h;
  const ct = Math.cos(-S.a * D2R), st = Math.sin(-S.a * D2R);
  const s = opts.size / Math.max(wM, hM); // mm per meter
  const Wmm = wM * s, Hmm = hM * s;
  let nx = Math.max(10, Math.round(Wmm / opts.res)), ny = Math.max(10, Math.round(Hmm / opts.res));
  const nTiles = (() => { const l = tileLayout(Wmm, Hmm, opts.bedW, opts.bedD, opts.margin); return l.rows * l.cols; })();
  const maxCells = Math.min(4000000, 600000 * nTiles);
  if (nx * ny > maxCells) { const f = Math.sqrt(maxCells / (nx * ny)); nx = Math.round(nx * f); ny = Math.round(ny * f); }
  const cx = Wmm / nx, cy = Hmm / ny;
  // [lon, lat] -> model mm in the (possibly rotated) zone frame, origin at its bottom-left corner
  const toMM = (ll) => { const x = (ll[0] - S.c.lng) * kx, y = (ll[1] - S.c.lat) * ky; return [(x * ct + y * st + wM / 2) * s, (-x * st + y * ct + hM / 2) * s]; };

  // Progress: elevation 0-20%, OpenStreetMap 20-32%, layer masks 32-40%, tiles 40-97%, preview 97-100%.
  setProgress(0.01, 'Downloading elevation…', true);
  cacheStats.elevHit = 0; cacheStats.elevNet = 0;
  const elevP = buildElevationSampler(b, cx / s, (k, n) => setProgress(0.2 * k / n, `Getting elevation (${k} of ${n} map tiles)…`, k < n));
  const osmP = fetchOSM(b, opts);
  const elevAt = await elevP;

  // Vertex elevation grid
  const NV = (nx + 1) * (ny + 1);
  const elev = new Float32Array(NV);
  let minE = Infinity, maxE = -Infinity;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const ll = selToLL(S, i * cx / s - wM / 2, j * cy / s - hM / 2);
    const e = elevAt(ll.lat, ll.lng);
    elev[j * (nx + 1) + i] = e; if (e < minE) minE = e; if (e > maxE) maxE = e;
  }
  const zT = new Float32Array(NV);
  for (let k = 0; k < NV; k++) zT[k] = opts.base + (elev[k] - minE) * s * opts.exag;
  const zAt = (x, y) => {
    const fx = Math.max(0, Math.min(nx - 1e-6, x / cx)), fy = Math.max(0, Math.min(ny - 1e-6, y / cy));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    const k = j * (nx + 1) + i;
    return (zT[k] * (1 - u) + zT[k + 1] * u) * (1 - v) + (zT[k + nx + 1] * (1 - u) + zT[k + nx + 2] * u) * v;
  };

  setProgress(0.22, 'Getting OpenStreetMap features (roads, water, parks, buildings)…', true);
  const osm = await osmP;
  const feats = classify(osm, opts);
  setProgress(0.32, `Drawing layers (${feats.buildings.length} buildings, ${feats.roads.length} roads)…`);
  await tick();

  // Rasterize area layers with anti-aliasing into a per-vertex coverage field (pixel centers on grid vertices).
  // The field is coverage - 0.5, so outlines can be traced between vertices for smooth edges.
  const raster = (draw) => {
    const W1 = nx + 1, H1 = ny + 1;
    const c = document.createElement('canvas'); c.width = W1; c.height = H1;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.strokeStyle = '#000'; g.lineCap = 'round'; g.lineJoin = 'round';
    g.setTransform(1 / cx, 0, 0, -1 / cy, 0.5, ny + 0.5); // mm -> px, flip y
    draw(g);
    const d = g.getImageData(0, 0, W1, H1).data;
    const m = new Float32Array(W1 * H1);
    for (let py = 0; py < H1; py++) for (let px = 0; px < W1; px++) m[(ny - py) * W1 + px] = d[(py * W1 + px) * 4 + 3] / 255 - 0.5;
    return m;
  };
  const pathPolys = (g, polys) => {
    g.beginPath();
    for (const p of polys) for (const r of p) r.forEach((ll, k) => { const q = toMM(ll); k ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); });
    g.fill('evenodd');
  };
  const strokeLines = (g, lines) => {
    for (const l of lines) {
      g.lineWidth = Math.max(l.w * s, opts.roadMin);
      g.beginPath();
      l.line.forEach((ll, k) => { const q = toMM(ll); k ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); });
      g.stroke();
    }
  };
  const bMask = raster((g) => pathPolys(g, feats.buildings.map((x) => x.rings)));
  setProgress(0.34); await tick();
  const rMask = raster((g) => strokeLines(g, feats.roads));
  setProgress(0.36); await tick();
  const wMask = raster((g) => { pathPolys(g, feats.waterPolys); strokeLines(g, feats.waterLines); });
  setProgress(0.38); await tick();
  const gMask = raster((g) => pathPolys(g, feats.green));
  setProgress(0.40); await tick();
  // Wall cut: everything outside the wall's closed outlines (and inside its openings) is removed.
  // cutMask is the wall coverage field (> 0 inside); every layer is clipped by it, so they share its edge.
  const cutMask = wall && $('wallCut').checked && wall.paths.some((p) => p.closed)
    ? raster((g) => {
      g.beginPath();
      for (const path of wall.paths) if (path.closed) path.pts.forEach((q, k) => { const pp = wallToPrint(q); const x = pp[0] + Wmm / 2, y = pp[1] + Hmm / 2; k ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.fill('evenodd');
    })
    : null;
  if (cutMask) for (let k = 0; k < NV; k++) {
    bMask[k] = Math.min(bMask[k], cutMask[k]);
    rMask[k] = Math.min(rMask[k], cutMask[k]);
    wMask[k] = Math.min(wMask[k], cutMask[k]);
    gMask[k] = Math.min(gMask[k], cutMask[k]);
  }
  // Priority: buildings > roads > water > parks. Taking the min with the negated higher layer
  // makes neighbouring outlines meet at the same points.
  for (let k = 0; k < NV; k++) {
    rMask[k] = Math.min(rMask[k], -bMask[k]);
    wMask[k] = Math.min(wMask[k], -bMask[k], -rMask[k]);
    gMask[k] = Math.min(gMask[k], -bMask[k], -rMask[k], -wMask[k]);
  }

  const zL = new Float32Array(NV);
  for (let k = 0; k < NV; k++) zL[k] = zT[k] + opts.layerH;
  const zLw = new Float32Array(NV);
  for (let k = 0; k < NV; k++) zLw[k] = zT[k] + opts.layerH * 0.67;

  // Bilinear sample of a per-vertex field at model mm (x, y).
  const fieldAt = (f, x, y) => {
    const fx = Math.max(0, Math.min(nx - 1e-6, x / cx)), fy = Math.max(0, Math.min(ny - 1e-6, y / cy));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * (nx + 1) + i;
    return (f[k] * (1 - u) + f[k + 1] * u) * (1 - v) + (f[k + nx + 1] * (1 - u) + f[k + nx + 2] * u) * v;
  };
  // Buildings in model mm (global), clipped to the whole area once.
  const bldg = [];
  for (const bd of feats.buildings) {
    const rings = bd.rings.map((r) => cleanRing(clipRing(cleanRing(r.map(toMM)), 0, 0, Wmm, Hmm))).filter((r) => r.length >= 3);
    if (!rings.length || Math.abs(signedArea(rings[0])) < 0.15) continue;
    // With a wall cut, keep only buildings standing fully inside the wall (no overhang past its edge).
    if (cutMask && rings[0].some((p) => fieldAt(cutMask, p[0], p[1]) <= 0)) continue;
    let zmin = Infinity, zmax = -Infinity;
    for (const p of rings[0]) { const z = zAt(p[0], p[1]); if (z < zmin) zmin = z; if (z > zmax) zmax = z; }
    bldg.push({ rings, zb: zmin, zt: zmax + opts.layerH + Math.max(opts.bMin, bd.h * s * opts.bScale) });
  }

  // Split into printer-bed tiles along grid-cell boundaries so neighbours share exact edge heights.
  const lay = tileLayout(Wmm, Hmm, opts.bedW, opts.bedD, opts.margin);
  const tiles = [];
  const cov = wall && $('wallOnly').checked ? wallCoverage({ W: Wmm, H: Hmm, lay }) : null;
  const nBuild = cov ? cov.n : lay.rows * lay.cols;
  const many = lay.rows * lay.cols > 1;
  // step: 0..5 parts done of the current tile
  const tileProg = async (step) => {
    const k = tiles.length;
    setProgress(0.40 + 0.57 * (k + step / 5) / Math.max(1, nBuild),
      many ? `Building tile ${k + 1} of ${nBuild}${step ? '' : '…'}${step ? ` (${['', 'terrain', 'roads', 'water', 'parks'][step]} done)…` : ''}` : `Building the model (${['terrain', 'roads', 'water', 'parks', 'buildings'][step]})…`);
    await tick();
  };
  for (let rj = 0; rj < lay.rows; rj++) for (let c = 0; c < lay.cols; c++) {
    if (cov && !cov.covered[(lay.rows - 1 - rj) * lay.cols + c]) continue;
    const i0 = Math.round(c * nx / lay.cols), i1 = Math.round((c + 1) * nx / lay.cols);
    const j0 = Math.round(rj * ny / lay.rows), j1 = Math.round((rj + 1) * ny / lay.rows);
    const tx = i1 - i0, ty = j1 - j0;
    const x0 = i0 * cx, y0 = j0 * cy, tw = tx * cx, th = ty * cy;
    const subV = (arr) => { const o = new Float32Array((tx + 1) * (ty + 1)); for (let j = 0; j <= ty; j++) for (let i = 0; i <= tx; i++) o[j * (tx + 1) + i] = arr[(j0 + j) * (nx + 1) + i0 + i]; return o; };
    const subM = (m) => { const o = new Uint8Array(tx * ty); for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) o[j * tx + i] = m[(j0 + j) * nx + i0 + i]; return o; };
    const tCut = cutMask ? subV(cutMask) : null;
    let cutIn = 0;
    if (tCut) { for (let k = 0; k < tCut.length; k++) if (tCut[k] > 0) cutIn++; if (!cutIn) continue; } // nothing of the wall here
    const meshes = {};
    for (const L0 of LAYERS) meshes[L0.id] = new Mesh(L0.id, L0.name, L0.color);
    const sT = subV(zT);
    await tileProg(0);
    // A tile the wall outline crosses gets its base cut to the outline; whole tiles keep the simple base.
    if (tCut && cutIn < tCut.length) contourMesh(meshes.terrain, tCut, tx, ty, cx, cy, sT, new Float32Array(tCut.length));
    else terrainMesh(meshes.terrain, tx, ty, cx, cy, sT);
    await tileProg(1);
    contourMesh(meshes.roads, subV(rMask), tx, ty, cx, cy, subV(zL), sT);
    await tileProg(2);
    contourMesh(meshes.water, subV(wMask), tx, ty, cx, cy, subV(zLw), sT);
    await tileProg(3);
    contourMesh(meshes.green, subV(gMask), tx, ty, cx, cy, subV(zLw), sT);
    await tileProg(4);
    let nb = 0;
    for (const bd of bldg) {
      const rings = bd.rings.map((r) => cleanRing(clipRing(r, x0, y0, x0 + tw, y0 + th)).map((p) => [p[0] - x0, p[1] - y0])).filter((r) => r.length >= 3);
      if (!rings.length || Math.abs(signedArea(rings[0])) < 0.15) continue;
      if (extrudePolygon(meshes.buildings, rings, bd.zb, bd.zt)) nb++;
    }
    const rowN = lay.rows - 1 - rj; // row letters counted from the north edge
    tiles.push({
      label: lay.rows * lay.cols > 1 ? tileLabel(rowN, c) : 'map', row: rowN, col: c,
      x0, y0, sizeMm: [tw, th], buildings: nb,
      meshes: LAYERS.map((l) => meshes[l.id].finalize()).filter((m) => m.triCount > 0),
    });
    setProgress(0.40 + 0.57 * tiles.length / Math.max(1, nBuild));
    await tick();
  }
  tiles.sort((a, b2) => a.row - b2.row || a.col - b2.col);

  let maxZ = 0;
  for (const t of tiles) for (const m of t.meshes) for (let k = 2; k < m.positions.length; k += 3) if (m.positions[k] > maxZ) maxZ = m.positions[k];
  const info = {
    bounds: b, angle: S.a, sizeMm: [Wmm, Hmm], grid: [nx, ny], elev: [minE, maxE], buildings: bldg.length,
    rows: lay.rows, cols: lay.cols, maxZ,
  };
  return { tiles, info };
}

function tileLabel(row, col) {
  let r = '', n = row;
  do { r = String.fromCharCode(65 + (n % 26)) + r; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return r + (col + 1);
}
function tileLayout(Wmm, Hmm, bedW, bedD, margin) {
  const uw = Math.max(10, bedW - 2 * margin), ud = Math.max(10, bedD - 2 * margin);
  const cols = Math.max(1, Math.ceil(Wmm / uw - 1e-9)), rows = Math.max(1, Math.ceil(Hmm / ud - 1e-9));
  return { cols, rows, tw: Wmm / cols, th: Hmm / rows };
}

// ---------- 3D preview ----------
let three = null;
function initThree() {
  const el = $('preview');
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
  camera.up.set(0, 0, 1);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8070, 0.75));
  const sun = new THREE.DirectionalLight(0xffffff, 0.7); sun.position.set(-1, -1.5, 2); scene.add(sun);
  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  const group = new THREE.Group(); scene.add(group);
  const resize = () => {
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(el);
  (function loop() { requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); })();
  three = { renderer, scene, camera, controls, group, resize };
}
function showPreview(model) {
  if (!three) initThree();
  const { group, camera, controls } = three;
  while (group.children.length) { const c = group.children.pop(); c.geometry.dispose(); c.material.dispose(); }
  const [W, H] = model.info.sizeMm;
  const gap = model.tiles.length > 1 ? Math.max(3, Math.max(W, H) * 0.02) : 0;
  const { rows, cols } = model.info;
  const totW = W + gap * (cols - 1), totH = H + gap * (rows - 1);
  for (const t of model.tiles) {
    const ox = t.x0 + t.col * gap - totW / 2, oy = t.y0 + (rows - 1 - t.row) * gap - totH / 2;
    for (const m of t.meshes) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
      g.setIndex(new THREE.BufferAttribute(m.indices, 1));
      g.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: m.color, roughness: 0.85, metalness: 0, flatShading: m.id === 'buildings' });
      const mesh = new THREE.Mesh(g, mat);
      mesh.position.set(ox, oy, 0);
      group.add(mesh);
    }
  }
  const R = Math.max(totW, totH);
  camera.position.set(0, -R * 1.25, R * 1.0);
  // Wall-sized prints are metres across: scale the view range with the model so nothing is clipped.
  camera.near = Math.max(0.5, R / 2000); camera.far = Math.max(5000, R * 10); camera.updateProjectionMatrix();
  controls.target.set(0, 0, model.info.maxZ * 0.3);
  three.resize();
}

// ---------- Export ----------
function stlBinary(m) {
  const n = m.triCount;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  const hdr = 'PrintAMaps ' + m.name;
  for (let i = 0; i < 80; i++) dv.setUint8(i, i < hdr.length ? hdr.charCodeAt(i) & 0x7f : 32);
  dv.setUint32(80, n, true);
  const P = m.positions, I = m.indices;
  let o = 84;
  for (let t = 0; t < n; t++) {
    const a = I[3 * t] * 3, b = I[3 * t + 1] * 3, c = I[3 * t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true); o += 12;
    for (const k of [a, b, c]) { dv.setFloat32(o, P[k], true); dv.setFloat32(o + 4, P[k + 1], true); dv.setFloat32(o + 8, P[k + 2], true); o += 12; }
    dv.setUint16(o, 0, true); o += 2;
  }
  return new Uint8Array(buf);
}
// Filament (extruder) number chosen for each layer in section 2.
function filamentFor(id) { const el = $('fil_' + id); return Math.max(1, Math.min(8, +(el && el.value) || (LAYERS.findIndex((l) => l.id === id) + 1))); }
const xmlEsc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// slicer: 'bambu' (Bambu Studio / OrcaSlicer: one object whose components are the parts, filaments in
// Metadata/model_settings.config) or 'prusa' (PrusaSlicer: one mesh, parts as triangle ranges with their
// extruder in Metadata/Slic3r_PE_model.config). Both open as one object with one part per color.
function build3MF(tile, bedW, bedD, slicer) {
  bedW = bedW || 256; bedD = bedD || 256;
  slicer = slicer || ($('slicer') ? $('slicer').value : 'bambu');
  const meshes = tile.meshes;
  const enc = new TextEncoder();
  const chunks = [];
  const push = (s) => chunks.push(enc.encode(s));
  const writeMesh = (list) => {
    push('   <mesh>\n    <vertices>\n');
    let s = '';
    for (const m of list) {
      const P = m.positions;
      for (let k = 0; k < P.length; k += 3) {
        s += `     <vertex x="${+P[k].toFixed(3)}" y="${+P[k + 1].toFixed(3)}" z="${+P[k + 2].toFixed(3)}"/>\n`;
        if (s.length > 1 << 20) { push(s); s = ''; }
      }
    }
    push(s + '    </vertices>\n    <triangles>\n'); s = '';
    let off = 0;
    for (const m of list) {
      const I = m.indices;
      for (let k = 0; k < I.length; k += 3) {
        s += `     <triangle v1="${I[k] + off}" v2="${I[k + 1] + off}" v3="${I[k + 2] + off}"/>\n`;
        if (s.length > 1 << 20) { push(s); s = ''; }
      }
      off += m.positions.length / 3;
    }
    push(s + '    </triangles>\n   </mesh>\n');
  };
  const title = `PrintAMaps ${tile.label}`;
  push('<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n');
  push(' <metadata name="Title">PrintAMaps model</metadata>\n <metadata name="Application">PrintAMaps</metadata>\n <metadata name="Copyright">Map data (c) OpenStreetMap contributors (ODbL). Elevation: Terrarium tiles (Mapzen, AWS Open Data).</metadata>\n');
  push(' <resources>\n  <basematerials id="1">\n');
  meshes.forEach((m) => push(`   <base name="${xmlEsc(m.name)}" displaycolor="${m.color.toUpperCase()}FF"/>\n`));
  push('  </basematerials>\n');
  let config, configName, top;
  if (slicer === 'prusa') {
    top = 2;
    push(`  <object id="${top}" name="${xmlEsc(title)}" type="model">\n`);
    writeMesh(meshes);
    push('  </object>\n </resources>\n');
    config = `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n <object id="${top}" instances_count="1">\n  <metadata type="object" key="name" value="${xmlEsc(title)}"/>\n`;
    let first = 0;
    for (const m of meshes) {
      const n = m.indices.length / 3;
      config += `  <volume firstid="${first}" lastid="${first + n - 1}">\n   <metadata type="volume" key="name" value="${xmlEsc(m.name)}"/>\n   <metadata type="volume" key="volume_type" value="ModelPart"/>\n   <metadata type="volume" key="extruder" value="${filamentFor(m.id)}"/>\n  </volume>\n`;
      first += n;
    }
    config += ' </object>\n</config>\n';
    configName = 'Metadata/Slic3r_PE_model.config';
  } else {
    meshes.forEach((m, idx) => {
      push(`  <object id="${idx + 2}" name="${xmlEsc(m.name)}" type="model" pid="1" pindex="${idx}">\n`);
      writeMesh([m]);
      push('  </object>\n');
    });
    top = meshes.length + 2;
    push(`  <object id="${top}" name="${xmlEsc(title)}" type="model">\n   <components>\n`);
    meshes.forEach((m, idx) => push(`    <component objectid="${idx + 2}"/>\n`));
    push('   </components>\n  </object>\n </resources>\n');
    config = `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n  <object id="${top}">\n    <metadata key="name" value="${xmlEsc(title)}"/>\n    <metadata key="extruder" value="${meshes.length ? filamentFor(meshes[0].id) : 1}"/>\n`;
    meshes.forEach((m, idx) => {
      config += `    <part id="${idx + 2}" subtype="normal_part">\n      <metadata key="name" value="${xmlEsc(m.name)}"/>\n      <metadata key="extruder" value="${filamentFor(m.id)}"/>\n    </part>\n`;
    });
    config += '  </object>\n</config>\n';
    configName = 'Metadata/model_settings.config';
  }
  const [W, H] = tile.sizeMm;
  push(` <build>\n  <item objectid="${top}" transform="1 0 0 0 1 0 0 0 1 ${(bedW / 2 - W / 2).toFixed(3)} ${(bedD / 2 - H / 2).toFixed(3)} 0"/>\n </build>\n</model>\n`);
  let len = 0; for (const c of chunks) len += c.length;
  const xml = new Uint8Array(len); let o = 0; for (const c of chunks) { xml.set(c, o); o += c.length; }
  return fflate.zipSync({
    '[Content_Types].xml': enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="text/xml"/></Types>'),
    '_rels/.rels': enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': [xml, { level: 6 }],
    [configName]: enc.encode(config),
  }, { level: 0 });
}
function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function baseName(model) {
  const b = model.info.bounds;
  return `printamaps_${((b.s + b.n) / 2).toFixed(4)}_${((b.w + b.e) / 2).toFixed(4)}`;
}

// ---------- UI wiring ----------
let current = null;
function showTab(which) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === which));
  $('mapPane').hidden = which !== 'map';
  $('previewPane').hidden = which !== 'preview';
  if (which === 'map') map.invalidateSize();
  if (which === 'preview' && three) three.resize();
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => { if (!t.disabled) showTab(t.dataset.tab); }));

function renderLegend(model) {
  const ul = $('legend'); ul.innerHTML = '';
  for (const L0 of LAYERS) {
    let tris = 0;
    for (const t of model.tiles) for (const m of t.meshes) if (m.id === L0.id) tris += m.triCount;
    if (!tris) continue;
    const li = document.createElement('li');
    li.innerHTML = `<span class="sw" style="background:${L0.color}"></span><span>${L0.name} · filament ${filamentFor(L0.id)}</span><span class="num">${tris.toLocaleString()} tris</span>`;
    ul.appendChild(li);
  }
  const i = model.info;
  let txt = `${i.sizeMm[0].toFixed(0)} × ${i.sizeMm[1].toFixed(0)} × ${i.maxZ.toFixed(1)} mm · elevation ${Math.round(i.elev[0])}–${Math.round(i.elev[1])} m · ${i.buildings} buildings`;
  if (model.tiles.length > 1) { const t = model.tiles[0]; txt += ` · ${i.rows} × ${i.cols} tiles of about ${t.sizeMm[0].toFixed(0)} × ${t.sizeMm[1].toFixed(0)} mm (A1 = top left)`; }
  $('modelInfo').textContent = txt;
}

$('genBtn').addEventListener('click', async () => {
  const btn = $('genBtn');
  btn.disabled = true; $('dl3mf').disabled = true; $('dlStl').disabled = true;
  try {
    const t0 = performance.now();
    current = await generate();
    setProgress(0.98, 'Showing the 3D preview…'); await tick();
    renderLegend(current);
    $('tabPreview').disabled = false;
    showTab('preview');
    showPreview(current);
    setProgress(1);
    $('dl3mf').disabled = false; $('dlStl').disabled = false;
    const nt = current.tiles.length;
    $('dl3mf').textContent = nt > 1 ? `Download ${nt} tiles (3MF .zip)` : 'Download 3MF';
    const reused = [cacheStats.osm && `OpenStreetMap data saved ${cacheStats.osm}`, cacheStats.elevHit && `${cacheStats.elevHit} saved elevation tile${cacheStats.elevHit > 1 ? 's' : ''}`].filter(Boolean);
    setStatus(`Model ready in ${((performance.now() - t0) / 1000).toFixed(1)} s${reused.length ? ' (reused ' + reused.join(' and ') + ')' : ''}. Each part is already set to its filament in the 3MF.`, 'ok');
    pruneCache().then(showCacheInfo);
  } catch (e) {
    console.error(e);
    setStatus(e.message || String(e), 'warn');
  } finally { btn.disabled = false; setTimeout(() => { if (!btn.disabled) setProgress(null); }, 1200); }
});
$('dl3mf').addEventListener('click', async () => {
  if (!current) return;
  const bw = +$('bedW').value || 256, bd = +$('bedD').value || 256;
  if (current.tiles.length === 1) {
    setStatus('Packing 3MF…'); await tick();
    download(build3MF(current.tiles[0], bw, bd), baseName(current) + '.3mf', 'model/3mf');
    setStatus('3MF saved. It holds one object with a part per color, each already set to its filament.', 'ok');
    return;
  }
  const files = {};
  for (const [k, t] of current.tiles.entries()) {
    setProgress(0.95 * k / current.tiles.length, `Packing tile ${t.label} (${k + 1} of ${current.tiles.length})…`); await tick();
    files[`${baseName(current)}_${t.label}.3mf`] = [build3MF(t, bw, bd), { level: 0 }];
  }
  setProgress(0.97, 'Zipping…'); await tick();
  download(fflate.zipSync(files), baseName(current) + `_${current.tiles.length}tiles_3mf.zip`, 'application/zip');
  setProgress(1); setTimeout(() => setProgress(null), 1200);
  setStatus(`ZIP saved with ${current.tiles.length} 3MF files, one per tile (A1 is the top-left tile). Each fits your bed and has one part per color.`, 'ok');
});
$('dlStl').addEventListener('click', async () => {
  if (!current) return;
  setStatus('Packing STL files…'); await tick();
  const files = {};
  const multi = current.tiles.length > 1;
  for (const [n, t] of current.tiles.entries()) {
    t.meshes.forEach((m, k) => { files[(multi ? t.label + '/' : '') + `${k + 1}_${m.id}.stl`] = stlBinary(m); });
    if (multi) setProgress(0.8 * (n + 1) / current.tiles.length, `Packing STL files (tile ${n + 1} of ${current.tiles.length})…`);
    await tick();
  }
  if (multi) { setProgress(0.85, 'Zipping…'); await tick(); }
  download(fflate.zipSync(files, { level: 6 }), baseName(current) + '_stl.zip', 'application/zip');
  if (multi) { setProgress(1); setTimeout(() => setProgress(null), 1200); }
  setStatus(multi ? 'ZIP saved with a folder per tile and one STL per color inside.' : 'ZIP saved with one STL per color. Import them together as one multi-part object.', 'ok');
});

$('cacheClear').addEventListener('click', async () => {
  await idb('elev', 'readwrite', (st) => st.clear());
  await idb('osm', 'readwrite', (st) => st.clear());
  await idb('osmdata', 'readwrite', (st) => st.clear());
  showCacheInfo();
  setStatus('Saved map data cleared. The next Generate downloads fresh data.', 'ok');
});
showCacheInfo();

document.querySelectorAll('select.fil').forEach((el) => el.addEventListener('change', () => { if (current) renderLegend(current); }));
// Swatches next to layer toggles
document.querySelectorAll('[data-sw]').forEach((el) => { const l = LAYERS.find((x) => x.id === el.dataset.sw); if (l) el.style.background = l.color; });

// ---------- Project: save / open / autosave ----------
// A project file holds the map view, the zone (center, size, rotation), every setting in the sidebar,
// and the wall DXF itself (its text, units and position), so it reopens exactly as it was.
const PROJECT_FIELDS = ['wallCut', 'square', 'useBuildings', 'useRoads', 'useMinor', 'useWater', 'useGreen', 'bedPreset', 'bedW', 'bedD', 'bedMargin',
  'size', 'baseH', 'exag', 'bScale', 'res', 'layerH', 'roadMin', 'bMin', 'wallOnly',
  'fil_terrain', 'fil_green', 'fil_water', 'fil_roads', 'fil_buildings', 'slicer'];
const AUTOSAVE_KEY = 'printamaps.autosave.v1';
var restoring = false, autosaveTimer = null; // var: updateSelInfo may call autosave() early
function projectState() {
  const v = map.getCenter(), settings = {};
  for (const id of PROJECT_FIELDS) { const el = $(id); if (el) settings[id] = el.type === 'checkbox' ? el.checked : el.value; }
  return {
    app: 'PrintAMaps', format: 1, savedAt: new Date().toISOString(),
    view: { lat: v.lat, lng: v.lng, zoom: map.getZoom() },
    zone: sel ? { lat: sel.c.lat, lng: sel.c.lng, w: sel.w, h: sel.h, angle: sel.a } : null,
    settings,
    wall: wall ? { name: wall.name, units: $('wallUnits').value, off: wall.off.slice(), dxf: wall.text } : null,
  };
}
function applyProject(p) {
  if (!p || p.app !== 'PrintAMaps' || !p.settings) throw new Error('This is not a PrintAMaps project file.');
  restoring = true;
  try {
    for (const id of PROJECT_FIELDS) {
      const el = $(id), v = p.settings[id];
      if (!el || v === undefined) continue;
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
    }
    if (p.view && isFinite(p.view.lat) && isFinite(p.view.lng)) map.setView([p.view.lat, p.view.lng], p.view.zoom || 15, { animate: false });
    wall = null; $('wallTools').hidden = true; $('wallInfo').textContent = '';
    let wallErr = null;
    if (p.wall && p.wall.dxf) {
      try { loadWallText(p.wall.dxf, p.wall.name || 'wall.dxf', { units: p.wall.units, off: p.wall.off, quiet: true }); }
      catch (e) { wallErr = e.message; }
    }
    const z = p.zone;
    if (z && isFinite(z.lat) && isFinite(z.lng) && z.w > 0 && z.h > 0) setSel({ c: L.latLng(z.lat, z.lng), w: +z.w, h: +z.h, a: +z.angle || 0 });
    else updateSelInfo();
    return { wallErr, wallMissing: !!(p.wall && !p.wall.dxf) };
  } finally { restoring = false; }
}
function autosave() {
  if (restoring) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    const st = projectState();
    try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(st)); }
    catch (e) {
      // Too big for browser storage (a very large DXF): keep everything except the DXF text.
      try { if (st.wall) st.wall.dxf = null; localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(st)); } catch (e2) { /* storage unavailable */ }
    }
  }, 400);
}
function projectFileName() {
  const d = new Date(), pad = (n) => String(n).padStart(2, '0');
  const stem = wall ? wall.name.replace(/\.dxf$/i, '').replace(/[^\w.-]+/g, '_') : 'project';
  return `printamaps_${stem}_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.printamaps.json`;
}
$('projSave').addEventListener('click', () => {
  download(new TextEncoder().encode(JSON.stringify(projectState(), null, 1)), projectFileName(), 'application/json');
  setStatus('Project saved. Use "Open project" to load it again later.' + (wall ? ' The wall DXF is included in the file.' : ''), 'ok');
});
$('projFile').addEventListener('change', () => {
  const f = $('projFile').files[0]; $('projFile').value = '';
  if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const r = applyProject(JSON.parse(String(rd.result)));
      autosave();
      setStatus(`Opened ${f.name}.` + (r.wallErr ? ' The wall DXF in it could not be read: ' + r.wallErr : ''), r.wallErr ? 'warn' : 'ok');
    } catch (e) {
      setStatus('Could not open that project: ' + (e instanceof SyntaxError ? 'the file is not valid JSON.' : e.message), 'warn');
    }
  };
  rd.readAsText(f);
});
$('projNew').addEventListener('click', () => {
  try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) { /* ignore */ }
  wall = null; $('wallTools').hidden = true; $('wallInfo').textContent = '';
  $('wallUnits').value = 'auto';
  selectionFromView();
  setStatus('Started a new project. Your saved project files are not affected.', 'ok');
});
document.querySelector('aside').addEventListener('input', autosave);
document.querySelector('aside').addEventListener('change', autosave);
map.on('moveend', autosave);

let restored = null;
try { const raw = localStorage.getItem(AUTOSAVE_KEY); if (raw) restored = applyProject(JSON.parse(raw)); } catch (e) { restored = null; }
if (!restored) selectionFromView();
setStatus(restored ? 'Your last session was restored.' + (restored.wallMissing ? ' The wall DXF was too large to keep in the browser: load it again or open your saved project file.' : '') : 'Pan to a place, draw an area (or keep the one shown), then generate.');
window.PrintAMaps = { get sel() { return sel; }, get wall() { return wall; }, projectState, applyProject, generate, build3MF, stlBinary, setSelection, map, get current() { return current; } };
})();
