#!/usr/bin/env node
/**
 * Generates a small folder tree of realistic 3D-printer files for testing
 * Slop Remover: binary/ASCII STL, 3MF, OBJ, PLY, AMF, G-code, STEP (text),
 * plus a deliberately corrupt STL and some non-3D files that must be ignored.
 *
 *   node scripts/make-demo-files.mjs [output-dir]
 */
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(process.argv[2] || 'demo-files');

/* ------------------------------ geometry --------------------------------- */
// Every helper returns a flat Float32Array of triangle vertices (xyz * 3 * n).

function box(w, d, h) {
  const x = w / 2, y = d / 2;
  const v = [
    [-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0],
    [-x, -y, h], [x, -y, h], [x, y, h], [-x, y, h],
  ];
  const f = [
    [0, 2, 1], [0, 3, 2], // bottom (facing down)
    [4, 5, 6], [4, 6, 7], // top
    [0, 1, 5], [0, 5, 4],
    [1, 2, 6], [1, 6, 5],
    [2, 3, 7], [2, 7, 6],
    [3, 0, 4], [3, 4, 7],
  ];
  return trisFrom(v, f);
}

/** Extrude a star-shaped polygon (fan triangulation) from z=0 to z=h. */
function extrudePolygon(pts, h) {
  const v = [];
  for (const p of pts) v.push([p[0], p[1], 0]);
  for (const p of pts) v.push([p[0], p[1], h]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  v.push([cx, cy, 0]); // bottom centre
  v.push([cx, cy, h]); // top centre
  const n = pts.length;
  const bc = 2 * n, tc = 2 * n + 1;
  const f = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    f.push([bc, j, i]); // bottom (reversed winding)
    f.push([tc, n + i, n + j]); // top
    f.push([i, j, n + j], [i, n + j, n + i]); // sides
  }
  return trisFrom(v, f);
}

const circle = (r, seg, phase = 0) => Array.from({ length: seg }, (_, i) => {
  const a = phase + (i / seg) * Math.PI * 2;
  return [Math.cos(a) * r, Math.sin(a) * r];
});
const gearPoly = (rOut, rIn, teeth) => {
  const pts = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const step = (Math.PI * 2) / teeth;
    pts.push([Math.cos(a) * rIn, Math.sin(a) * rIn]);
    pts.push([Math.cos(a + step * 0.18) * rOut, Math.sin(a + step * 0.18) * rOut]);
    pts.push([Math.cos(a + step * 0.42) * rOut, Math.sin(a + step * 0.42) * rOut]);
    pts.push([Math.cos(a + step * 0.6) * rIn, Math.sin(a + step * 0.6) * rIn]);
  }
  return pts;
};
const starPoly = (rOut, rIn, points) => {
  const pts = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? rOut : rIn;
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
};

function sphere(r, segW = 32, segH = 16) {
  const v = [];
  for (let j = 0; j <= segH; j++) {
    const phi = (j / segH) * Math.PI;
    for (let i = 0; i <= segW; i++) {
      const th = (i / segW) * Math.PI * 2;
      v.push([r * Math.sin(phi) * Math.cos(th), r * Math.sin(phi) * Math.sin(th), r * Math.cos(phi)]);
    }
  }
  const f = [];
  for (let j = 0; j < segH; j++) {
    for (let i = 0; i < segW; i++) {
      const a = j * (segW + 1) + i, b = a + segW + 1;
      f.push([a, b, a + 1], [a + 1, b, b + 1]);
    }
  }
  return trisFrom(v, f);
}

function torus(R, r, segU = 36, segV = 16) {
  const v = [];
  for (let i = 0; i <= segU; i++) {
    const u = (i / segU) * Math.PI * 2;
    for (let j = 0; j <= segV; j++) {
      const w = (j / segV) * Math.PI * 2;
      v.push([(R + r * Math.cos(w)) * Math.cos(u), (R + r * Math.cos(w)) * Math.sin(u), r * Math.sin(w)]);
    }
  }
  const f = [];
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * (segV + 1) + j, b = a + segV + 1;
      f.push([a, b, a + 1], [a + 1, b, b + 1]);
    }
  }
  return trisFrom(v, f);
}

/** A rough "boat" hull: lofted rounded rectangles, plus a cabin box. */
function boat() {
  const sections = [];
  const L = 60, W = 30;
  const n = 18;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const z = -15 + t * 12; // keel to deck (file is Z-up)
    const taper = Math.pow(Math.sin((1 - t) * Math.PI * 0.5 + 0.25), 0.7);
    const lengthScale = 0.35 + 0.65 * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5);
    const halfW = (W / 2) * taper;
    const bow = (L / 2) * (1 - 0.55 * taper);
    const stern = -(L / 2) * lengthScale;
    sections.push({ z, halfW, bow, stern });
  }
  const ringPts = (s, m) => {
    // m points around a rounded rectangle-ish profile, ordered CCW looking from +Z
    const pts = [];
    const steps = 14;
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const cx = Math.cos(a), sy = Math.sin(a);
      const px = cx > 0 ? s.bow : -s.stern;
      pts.push([cx * px, sy * s.halfW, s.z]);
    }
    return pts;
  };
  const v = [];
  const rings = [];
  for (const s of sections) {
    const ring = ringPts(s, 14);
    rings.push(ring);
    for (const p of ring) v.push(p);
  }
  const f = [];
  const m = 14;
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < m; k++) {
      const a = i * m + k, b = i * m + (k + 1) % m, c = (i + 1) * m + k, d = (i + 1) * m + (k + 1) % m;
      f.push([a, c, b], [b, c, d]);
    }
  }
  // deck cap
  const deckStart = v.length;
  const top = sections[sections.length - 1];
  v.push([0, 0, top.z]);
  for (let k = 0; k < m; k++) f.push([deckStart, (rings.length - 1) * m + k, (rings.length - 1) * m + (k + 1) % m]);
  // cabin
  const cabin = box(16, 12, 8);
  const cabinOff = v.length;
  for (let i = 0; i < cabin.length; i += 3) v.push([cabin[i], cabin[i + 1], cabin[i + 2] + top.z]);
  for (let t = 0; t < cabin.length / 9; t++) f.push([cabinOff + t * 3, cabinOff + t * 3 + 1, cabinOff + t * 3 + 2]);
  return trisFrom(v, f);
}

function trisFrom(v, f) {
  const out = new Float32Array(f.length * 9);
  let o = 0;
  for (const [a, b, c] of f) {
    out[o++] = v[a][0]; out[o++] = v[a][1]; out[o++] = v[a][2];
    out[o++] = v[b][0]; out[o++] = v[b][1]; out[o++] = v[b][2];
    out[o++] = v[c][0]; out[o++] = v[c][1]; out[o++] = v[c][2];
  }
  return out;
}

/* ------------------------------- writers --------------------------------- */

function binarySTL(tris, name = 'demo') {
  const n = tris.length / 9;
  const buf = Buffer.alloc(84 + n * 50);
  buf.write(name.slice(0, 79), 0, 'ascii');
  buf.writeUInt32LE(n, 80);
  let o = 84;
  for (let i = 0; i < n; i++) {
    const ax = tris[i * 9], ay = tris[i * 9 + 1], az = tris[i * 9 + 2];
    const bx = tris[i * 9 + 3], by = tris[i * 9 + 4], bz = tris[i * 9 + 5];
    const cx = tris[i * 9 + 6], cy = tris[i * 9 + 7], cz = tris[i * 9 + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const f of [nx, ny, nz, ax, ay, az, bx, by, bz, cx, cy, cz]) { buf.writeFloatLE(f, o); o += 4; }
    buf.writeUInt16LE(0, o); o += 2;
  }
  return buf;
}

function asciiSTL(tris) {
  const n = tris.length / 9;
  const lines = [`solid demo`];
  for (let i = 0; i < n; i++) {
    const p = (k) => `${tris[i * 9 + k]} ${tris[i * 9 + k + 1]} ${tris[i * 9 + k + 2]}`;
    lines.push(`  facet normal 0 0 0`, `    outer loop`, `      vertex ${p(0)}`, `      vertex ${p(3)}`, `      vertex ${p(6)}`, `    endloop`, `  endfacet`);
  }
  lines.push('endsolid demo');
  return lines.join('\n');
}

function objText(groups) {
  let lines = ['# generated by make-demo-files', 'o demo'];
  let vOff = 1;
  for (const [name, tris] of groups) {
    lines.push(`g ${name}`, 'usemtl default');
    for (let i = 0; i < tris.length; i += 3) lines.push(`v ${tris[i]} ${tris[i + 1]} ${tris[i + 2]}`);
    const n = tris.length / 9;
    for (let i = 0; i < n; i++) lines.push(`f ${vOff + i * 3} ${vOff + i * 3 + 1} ${vOff + i * 3 + 2}`);
    vOff += tris.length / 3;
  }
  return lines.join('\n');
}

function plyText(tris) {
  const n = tris.length / 9;
  const lines = ['ply', 'format ascii 1.0', 'comment generated', `element vertex ${n * 3}`, 'property float x', 'property float y', 'property float z', 'property uchar red', 'property uchar green', 'property uchar blue', `element face ${n}`, 'property list uchar int vertex_indices', 'end_header'];
  for (let i = 0; i < n * 3; i++) {
    const x = tris[i * 3], y = tris[i * 3 + 1], z = tris[i * 3 + 2];
    const t = (z + 20) / 40;
    lines.push(`${x} ${y} ${z} ${Math.round(80 + 160 * t)} ${Math.round(160 - 80 * t)} ${Math.round(200 - 120 * t)}`);
  }
  for (let i = 0; i < n; i++) lines.push(`3 ${i * 3} ${i * 3 + 1} ${i * 3 + 2}`);
  return lines.join('\n');
}

function amfText(tris, color = [0.35, 0.55, 0.9]) {
  const n = tris.length / 9;
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<amf unit="millimeter">', '  <metadata type="title">demo</metadata>', '  <object id="1">', '    <mesh>', '      <vertices>'];
  for (let i = 0; i < n * 3; i++) lines.push(`        <vertex><coordinates><x>${tris[i * 3]}</x><y>${tris[i * 3 + 1]}</y><z>${tris[i * 3 + 2]}</z></coordinates></vertex>`);
  lines.push('      </vertices>', '      <volume>', `        <color><r>${color[0]}</r><g>${color[1]}</g><b>${color[2]}</b></color>`);
  for (let i = 0; i < n; i++) lines.push(`        <triangle><v1>${i * 3}</v1><v2>${i * 3 + 1}</v2><v3>${i * 3 + 2}</v3></triangle>`);
  lines.push('      </volume>', '    </mesh>', '  </object>', '</amf>');
  return lines.join('\n');
}

/* -------------------------------- 3MF ------------------------------------ */
// Minimal ZIP writer (stored / no compression) + CRC32, enough for a valid 3MF.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zipStore(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const dosTime = 0x6000; // arbitrary valid time/date
  const dosDate = 0x5a21;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const crc = crc32(dataBuf);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    chunks.push(local, dataBuf);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    central.push(cd);
    offset += local.length + dataBuf.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, end]);
}

function meshXML(tris, color = '#4f8ef7') {
  const v = [];
  const idx = new Map();
  const faces = [];
  for (let i = 0; i < tris.length; i += 3) {
    const key = `${tris[i]},${tris[i + 1]},${tris[i + 2]}`;
    if (!idx.has(key)) { idx.set(key, v.length); v.push(key.split(',').map(Number)); }
    faces.push(idx.get(key));
  }
  const out = [];
  for (const p of v) out.push(`        <vertex x="${p[0]}" y="${p[1]}" z="${p[2]}"/>`);
  const tri = [];
  for (let i = 0; i < faces.length; i += 3) tri.push(`        <triangle v1="${faces[i]}" v2="${faces[i + 1]}" v3="${faces[i + 2]}"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Title">demo</metadata>
  <metadata name="Application">Slop Remover demo</metadata>
  <resources>
    <basematerials id="1">
      <base name="Plastic" displaycolor="${color}FF"/>
    </basematerials>
    <object id="2" type="model" pid="1" pindex="0">
      <mesh>
        <vertices>
${out.join('\n')}
        </vertices>
        <triangles>
${tri.join('\n')}
        </triangles>
      </mesh>
    </object>
  </resources>
  <build>
    <item objectid="2"/>
  </build>
</model>
`;
}

function threeMF(tris, color) {
  const zip = zipStore([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rel0" Target="/3D/3dmodel.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`],
    ['3D/3dmodel.model', meshXML(tris, color)],
  ]);
  return zip;
}

/* -------------------------------- G-code --------------------------------- */

function gcodeBox(size = 30, height = 8, layerH = 0.2, name = 'cube') {
  const lines = [`; ${name} - generated by make-demo-files`, '; filament used [mm] = 0', 'M82 ; absolute extrusion', 'G90 ; absolute XYZ', 'G28 ; home', 'G92 E0', 'G1 Z0.2 F600', 'G1 X0 Y0 F3000'];
  const half = size / 2;
  const inset = (k) => half - k * 0.42;
  let e = 0;
  const lw = 0.42;
  const layers = Math.round(height / layerH);
  for (let l = 0; l < layers; l++) {
    const z = (l + 1) * layerH;
    lines.push(`;LAYER:${l}`, `G1 Z${z.toFixed(2)} F600`);
    for (let k = 2; k >= 0; k--) {
      const s = inset(k);
      const corners = [[-s, -s], [s, -s], [s, s], [-s, s]];
      lines.push(`G1 X${corners[0][0].toFixed(2)} Y${corners[0][1].toFixed(2)} F6000`);
      for (let c = 1; c <= 4; c++) {
        const [px, py] = corners[c % 4];
        const [qx, qy] = corners[c - 1];
        const len = Math.hypot(px - qx, py - qy);
        e += len * lw * layerH / (Math.PI * 1.75 * 1.75 / 4) * 0.9 + len * 0.05;
        lines.push(`G1 X${px.toFixed(2)} Y${py.toFixed(2)} E${e.toFixed(4)} F1800`);
      }
    }
    // sparse infill, alternating angle
    const angle = l % 2 === 0 ? 45 : -45;
    const rad = (angle * Math.PI) / 180;
    const spacing = 4;
    const inner = inset(3);
    for (let d = -inner; d <= inner; d += spacing) {
      const cx = Math.cos(rad) * d, cy = Math.sin(rad) * d;
      const dx = -Math.sin(rad), dy = Math.cos(rad);
      // clip to square via simple parameter search
      let tMax = inner * 2;
      for (const axis of [0, 1]) {
        const c = axis === 0 ? cx : cy, dd = axis === 0 ? dx : dy;
        if (Math.abs(dd) > 1e-6) tMax = Math.min(tMax, Math.abs((Math.sign(dd) * inner - c) / dd));
      }
      const x1 = cx - dx * tMax, y1 = cy - dy * tMax, x2 = cx + dx * tMax, y2 = cy + dy * tMax;
      lines.push(`G1 E${(e - 2).toFixed(4)} F2400 ; retract`);
      lines.push(`G0 X${x1.toFixed(2)} Y${y1.toFixed(2)} F6000`);
      lines.push(`G1 E${e.toFixed(4)} F2400 ; unretract`);
      const len = Math.hypot(x2 - x1, y2 - y1);
      e += len * lw * layerH / (Math.PI * 1.75 * 1.75 / 4) * 0.9 + len * 0.05;
      lines.push(`G1 X${x2.toFixed(2)} Y${y2.toFixed(2)} E${e.toFixed(4)} F2400`);
    }
  }
  lines.push(`G1 E${(e - 4).toFixed(4)} F2400`, 'G1 Z' + (height + 10).toFixed(2) + ' F600', 'G0 X0 Y150 F6000', 'M104 S0 ; turn off nozzle', 'M140 S0 ; turn off bed', 'M84 ; motors off');
  return lines.join('\n');
}

function gcodeVase(r = 25, height = 60, layerH = 0.25, seg = 72) {
  const lines = ['; twist vase - generated by make-demo-files', 'M83 ; relative extrusion', 'G90', 'G28', 'G92 E0', 'G1 Z0.25 F600'];
  const layers = Math.round(height / layerH);
  for (let l = 0; l < layers; l++) {
    const z = (l + 1) * layerH;
    const rr = r * (1 + 0.12 * Math.sin((l / layers) * Math.PI * 3)) + l * 0.05;
    const twist = (l / layers) * Math.PI * 0.6;
    lines.push(`;LAYER:${l}`, `G1 Z${z.toFixed(2)} F600`);
    for (let i = 0; i <= seg; i++) {
      const a = twist + (i / seg) * Math.PI * 2;
      const wobble = 1 + 0.06 * Math.sin(a * 6 + l * 0.15);
      const x = Math.cos(a) * rr * wobble, y = Math.sin(a) * rr * wobble;
      lines.push(`G1 X${x.toFixed(2)} Y${y.toFixed(2)} E0.045 F2400`);
    }
    lines.push('G0 X0 Y0 F6000');
  }
  lines.push('G1 Z' + (height + 10).toFixed(2) + ' F600', 'M104 S0', 'M140 S0', 'M84');
  return lines.join('\n');
}

/* ------------------------------- assembly -------------------------------- */

const days = (n) => new Date(Date.now() - n * 86400e3);
function write(rel, content, ageDays) {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  fs.utimesSync(file, days(ageDays), days(ageDays));
}

fs.rmSync(OUT, { recursive: true, force: true });

write('Downloads/dragon_egg_v3_final_FINAL.stl', binarySTL(sphere(22, 40, 24)), 1);
write('Downloads/ai_generated_frog_4.stl', binarySTL(torus(14, 6)), 2);
write('Downloads/3DBenchy.stl', binarySTL(boat()), 40);
write('Downloads/cable_clip_x12.stl', binarySTL(box(25, 12, 10)), 9);
write('Downloads/corrupted_download.stl', Buffer.from('this is not a binary STL, it is a corrupted download'), 3);
write('Downloads/README.txt', 'Thanks for downloading! Please rate the model.\n', 40);
write('Downloads/preview.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]), 40);

write('Models/gear_40t.stl', binarySTL(extrudePolygon(gearPoly(20, 16, 20), 6)), 12);
write('Models/star_ornament.stl', binarySTL(extrudePolygon(starPoly(20, 9, 5), 4)), 12);
write('Models/hex_tray.stl', binarySTL(extrudePolygon(circle(28, 6, Math.PI / 6), 8)), 30);
write('Models/ascii_part.stl', asciiSTL(box(10, 10, 10)), 70);

// L-bracket as an OBJ with two groups
const wall = box(4, 20, 30);
const wallMoved = new Float32Array(wall.length);
for (let i = 0; i < wall.length; i += 3) { wallMoved[i] = wall[i] - 18; wallMoved[i + 1] = wall[i + 1]; wallMoved[i + 2] = wall[i + 2] + 4; }
write('Models/bracket_rev_C.obj', objText([['base', box(40, 20, 4)], ['wall', wallMoved]]), 5);

write('Models/scan_broken.ply', plyText(sphere(18, 24, 12)), 25);
write('Models/plate.3mf', threeMF(extrudePolygon(circle(30, 48), 3), '#e0703c'), 6);
write('Models/gridfinity_hex.3mf', threeMF(extrudePolygon(circle(21, 6), 50), '#5dbb63'), 15);
write('Models/widget.amf', amfText(torus(12, 5, 28, 12), [0.8, 0.3, 0.5]), 50);
write('Models/mounting_plate.step', `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('Open CASCADE Shape Model'),'2;1');
FILE_NAME('mounting_plate.step','2024-11-02T10:00:00',('Author'),('Organization'),'Open CASCADE STEP processor 7.7','Open CASCADE 7.7','Unknown');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
/* demo placeholder - real STEP data omitted */
#1 = APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#2);
ENDSEC;
END-ISO-10303-21;
`, 90);
write('Models/phone_stand_v2.gcode', gcodeBox(40, 6, 0.2, 'phone stand'), 4);
write('Models/tiny-test-cube.gcode', gcodeBox(20, 20, 0.2, 'calibration cube'), 1);
write('Models/old/vase_twist.gcode', gcodeVase(), 120);
write('Models/old/first_print_ever.stl', binarySTL(box(20, 20, 10)), 400);
write('Models/old/calicat.gcode', gcodeBox(50, 30, 0.28, 'calicat'), 300);

const count = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(dir, e.name)) : 1), 0);
console.log(`Wrote ${count(OUT)} files to ${OUT}`);
