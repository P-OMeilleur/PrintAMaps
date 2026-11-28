// ---------- DXF reading (2D outlines) ----------
// Returns { paths: [{ pts: [[x, y], ...], closed }], units: 'mm' | 'cm' | 'm' | 'in' | 'ft' | null, skipped: {TYPE: n} }
function parseDXF(text) {
  const lines = text.split(/\r\n|\r|\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i], 10), lines[i + 1].trim()]);
  const UNITS = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };
  let units = null;
  for (let i = 0; i < pairs.length - 1; i++) {
    if (pairs[i][0] === 9 && pairs[i][1] === '$INSUNITS') {
      for (let k = i + 1; k < Math.min(i + 4, pairs.length); k++) if (pairs[k][0] === 70) { units = UNITS[+pairs[k][1]] || null; break; }
      break;
    }
  }
  // Split into entity records: each starts at a group-0 pair.
  const blocks = {}, entities = [];
  let section = null, curBlock = null, rec = null;
  const flush = () => {
    if (!rec) return;
    if (section === 'ENTITIES') entities.push(rec);
    else if (section === 'BLOCKS' && curBlock && rec.type !== 'BLOCK' && rec.type !== 'ENDBLK') curBlock.ents.push(rec);
    rec = null;
  };
  for (let i = 0; i < pairs.length; i++) {
    const [code, val] = pairs[i];
    if (code === 0) {
      flush();
      if (val === 'SECTION') { const n = pairs[i + 1]; section = n && n[0] === 2 ? n[1] : null; i++; continue; }
      if (val === 'ENDSEC') { section = null; continue; }
      if (val === 'EOF') break;
      rec = { type: val, g: [] };
      if (section === 'BLOCKS' && val === 'BLOCK') {
        let name = null, bx = 0, by = 0;
        for (let k = i + 1; k < pairs.length && pairs[k][0] !== 0; k++) {
          if (pairs[k][0] === 2) name = pairs[k][1];
          if (pairs[k][0] === 10) bx = +pairs[k][1];
          if (pairs[k][0] === 20) by = +pairs[k][1];
        }
        curBlock = { name, base: [bx, by], ents: [] };
        if (name) blocks[name] = curBlock;
      }
      if (val === 'ENDBLK') curBlock = null;
      continue;
    }
    if (rec) rec.g.push([code, val]);
  }
  flush();

  const paths = [], skipped = {};
  const get = (r, c, d) => { for (const [k, v] of r.g) if (k === c) return +v; return d; };
  const arcPts = (cx, cy, r, a0, a1) => {
    while (a1 <= a0) a1 += 360;
    const n = Math.max(8, Math.ceil((a1 - a0) / 6));
    const out = [];
    for (let k = 0; k <= n; k++) { const a = (a0 + (a1 - a0) * k / n) * Math.PI / 180; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    return out;
  };
  const bulgePts = (p, q, b) => {
    // arc from p to q with bulge b = tan(theta/4)
    const th = 4 * Math.atan(b), dx = q[0] - p[0], dy = q[1] - p[1], chord = Math.hypot(dx, dy);
    if (!chord) return [];
    const r = chord / (2 * Math.sin(th / 2));
    const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
    const d = r * Math.cos(th / 2); // distance from chord midpoint to center (signed)
    const cx = mx - d * dy / chord, cy = my + d * dx / chord;
    const a0 = Math.atan2(p[1] - cy, p[0] - cx);
    const n = Math.max(2, Math.ceil(Math.abs(th) / (6 * Math.PI / 180)));
    const out = [];
    for (let k = 1; k < n; k++) { const a = a0 + th * k / n; out.push([cx + Math.abs(r) * Math.cos(a), cy + Math.abs(r) * Math.sin(a)]); }
    return out;
  };
  const withBulges = (verts, closed) => {
    const out = [];
    const n = verts.length;
    for (let k = 0; k < n; k++) {
      out.push([verts[k].x, verts[k].y]);
      const nxt = k + 1 < n ? verts[k + 1] : (closed ? verts[0] : null);
      if (nxt && verts[k].b) out.push(...bulgePts([verts[k].x, verts[k].y], [nxt.x, nxt.y], verts[k].b));
    }
    return out;
  };

  function emit(ents, xf, depth) {
    const T = (p) => xf(p[0], p[1]);
    for (let idx = 0; idx < ents.length; idx++) {
      const r = ents[idx];
      switch (r.type) {
        case 'LINE':
          paths.push({ pts: [T([get(r, 10, 0), get(r, 20, 0)]), T([get(r, 11, 0), get(r, 21, 0)])], closed: false });
          break;
        case 'LWPOLYLINE': {
          const verts = [];
          for (const [k, v] of r.g) {
            if (k === 10) verts.push({ x: +v, y: 0, b: 0 });
            else if (k === 20 && verts.length) verts[verts.length - 1].y = +v;
            else if (k === 42 && verts.length) verts[verts.length - 1].b = +v;
          }
          const closed = (get(r, 70, 0) & 1) === 1;
          if (verts.length >= 2) paths.push({ pts: withBulges(verts, closed).map(T), closed });
          break;
        }
        case 'POLYLINE': {
          const closed = (get(r, 70, 0) & 1) === 1;
          const verts = [];
          while (idx + 1 < ents.length && ents[idx + 1].type === 'VERTEX') { idx++; const v = ents[idx]; verts.push({ x: get(v, 10, 0), y: get(v, 20, 0), b: get(v, 42, 0) }); }
          if (idx + 1 < ents.length && ents[idx + 1].type === 'SEQEND') idx++;
          if (verts.length >= 2) paths.push({ pts: withBulges(verts, closed).map(T), closed });
          break;
        }
        case 'CIRCLE': {
          const pts = arcPts(get(r, 10, 0), get(r, 20, 0), get(r, 40, 0), 0, 360); pts.pop();
          paths.push({ pts: pts.map(T), closed: true });
          break;
        }
        case 'ARC':
          paths.push({ pts: arcPts(get(r, 10, 0), get(r, 20, 0), get(r, 40, 0), get(r, 50, 0), get(r, 51, 360)).map(T), closed: false });
          break;
        case 'ELLIPSE': {
          const cx = get(r, 10, 0), cy = get(r, 20, 0), mx = get(r, 11, 1), my = get(r, 21, 0), ratio = get(r, 40, 1);
          let t0 = get(r, 41, 0), t1 = get(r, 42, Math.PI * 2);
          while (t1 <= t0) t1 += Math.PI * 2;
          const full = Math.abs(t1 - t0 - Math.PI * 2) < 1e-6;
          const n = Math.max(12, Math.ceil((t1 - t0) / 0.1)), pts = [];
          for (let k = 0; k <= n; k++) { const t = t0 + (t1 - t0) * k / n; pts.push([cx + mx * Math.cos(t) - my * ratio * Math.sin(t), cy + my * Math.cos(t) + mx * ratio * Math.sin(t)]); }
          if (full) pts.pop();
          paths.push({ pts: pts.map(T), closed: full });
          break;
        }
        case 'SPLINE': {
          // Approximate with fit points when present, otherwise the control polygon.
          const fit = [], ctl = [];
          for (const [k, v] of r.g) {
            if (k === 11) fit.push([+v, 0]); else if (k === 21 && fit.length) fit[fit.length - 1][1] = +v;
            if (k === 10) ctl.push([+v, 0]); else if (k === 20 && ctl.length) ctl[ctl.length - 1][1] = +v;
          }
          const pts = fit.length >= 2 ? fit : ctl;
          if (pts.length >= 2) paths.push({ pts: pts.map(T), closed: (get(r, 70, 0) & 1) === 1 });
          break;
        }
        case 'INSERT': {
          const b = blocks[r.g.find(([k]) => k === 2)?.[1]];
          if (!b || depth > 6) { skipped.INSERT = (skipped.INSERT || 0) + 1; break; }
          const ix = get(r, 10, 0), iy = get(r, 20, 0), sx = get(r, 41, 1), sy = get(r, 42, 1), rot = get(r, 50, 0) * Math.PI / 180;
          const cs = Math.cos(rot), sn = Math.sin(rot);
          emit(b.ents, (x, y) => { const lx = (x - b.base[0]) * sx, ly = (y - b.base[1]) * sy; return xf(ix + lx * cs - ly * sn, iy + lx * sn + ly * cs); }, depth + 1);
          break;
        }
        case 'VERTEX': case 'SEQEND': case 'ATTRIB': case 'ATTDEF': break;
        default: skipped[r.type] = (skipped[r.type] || 0) + 1;
      }
    }
  }
  emit(entities, (x, y) => [x, y], 0);
  return { paths: paths.filter((p) => p.pts.every((q) => isFinite(q[0]) && isFinite(q[1]))), units, skipped };
}
