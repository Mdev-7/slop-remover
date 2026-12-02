import * as THREE from 'three';

/**
 * Minimal but robust G-code parser that turns extrusion/travel moves into a
 * THREE.LineSegments (vertex-coloured by height) plus a few stats for the UI.
 *
 * Handles: G0/G1 moves, G90/G91 (absolute/relative XYZ), M82/M83 (absolute/
 * relative E), G92 (set position), G20/G21 (inches/mm), G28 (home), N line numbers.
 * Travels are drawn faintly and dropped first if the file is huge.
 */
export function buildGcodeGeometry(text, { maxSegments = 350000 } = {}) {
  const extPos = [];   // extrusion segments (flat xyz pairs)
  const extZ = [];     // z per segment (for colouring)
  const travelPos = [];
  const layerZ = new Set();

  let x = 0, y = 0, z = 0, e = 0;
  let absoluteXYZ = true;
  let absoluteE = true;
  let unit = 1; // mm
  let filament = 0;
  let extrudeLen = 0;

  const lines = text.split(/\r?\n/);
  const wordRe = /([A-Za-z])\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;

  for (let li = 0; li < lines.length; li++) {
    let line = lines[li];
    // strip comments: ";" full line / trailing, "( ... )" inline
    const semi = line.indexOf(';');
    if (semi !== -1) line = line.slice(0, semi);
    line = line.replace(/\([^)]*\)/g, ' ').trim();
    if (!line) continue;

    let cmd = null;
    const axes = {};
    wordRe.lastIndex = 0;
    let m;
    while ((m = wordRe.exec(line))) {
      const letter = m[1].toUpperCase();
      const value = parseFloat(m[2]);
      if (letter === 'N' && cmd === null) continue; // line number prefix
      if (cmd === null) { cmd = letter + Math.round(value); continue; }
      if ('XYZE'.includes(letter)) axes[letter] = value;
    }
    if (!cmd) continue;

    if (cmd === 'G90') { absoluteXYZ = true; continue; }
    if (cmd === 'G91') { absoluteXYZ = false; continue; }
    if (cmd === 'M82') { absoluteE = true; continue; }
    if (cmd === 'M83') { absoluteE = false; continue; }
    if (cmd === 'G20') { unit = 25.4; continue; }
    if (cmd === 'G21') { unit = 1; continue; }
    if (cmd === 'G28') {
      // homing: axes named (or all, if none) go to origin
      const named = Object.keys(axes).filter((k) => k !== 'E');
      if (named.length === 0 || named.includes('X')) x = 0;
      if (named.length === 0 || named.includes('Y')) y = 0;
      if (named.length === 0 || named.includes('Z')) z = 0;
      continue;
    }
    if (cmd === 'G92') {
      const named = Object.keys(axes);
      if (named.length === 0) { x = 0; y = 0; z = 0; e = 0; continue; }
      if ('X' in axes) x = axes.X * unit;
      if ('Y' in axes) y = axes.Y * unit;
      if ('Z' in axes) z = axes.Z * unit;
      if ('E' in axes) e = axes.E;
      continue;
    }
    if (cmd !== 'G0' && cmd !== 'G1') continue;

    const nx = 'X' in axes ? (absoluteXYZ ? axes.X * unit : x + axes.X * unit) : x;
    const ny = 'Y' in axes ? (absoluteXYZ ? axes.Y * unit : y + axes.Y * unit) : y;
    const nz = 'Z' in axes ? (absoluteXYZ ? axes.Z * unit : z + axes.Z * unit) : z;
    const ne = 'E' in axes ? (absoluteE ? axes.E : e + axes.E) : e;

    const de = ne - e;
    const moved = nx !== x || ny !== y || nz !== z;
    if (moved) {
      if (de > 1e-6) {
        extPos.push(x, y, z, nx, ny, nz);
        extZ.push(nz);
        layerZ.add(Math.round(nz * 100) / 100);
        extrudeLen += Math.hypot(nx - x, ny - y, nz - z);
      } else {
        travelPos.push(x, y, z, nx, ny, nz);
      }
    }
    if (de > 0) filament += de;
    x = nx; y = ny; z = nz; e = ne;
  }

  // Bounding box of the *printed* material (travels are clipped to it when drawing,
  // so parking moves and the final lift don't shrink the preview).
  let bxMin = Infinity, bxMax = -Infinity, byMin = Infinity, byMax = -Infinity, bzMin = Infinity, bzMax = -Infinity;
  for (let i = 0; i < extPos.length; i += 3) {
    const px = extPos[i], py = extPos[i + 1], pz = extPos[i + 2];
    if (px < bxMin) bxMin = px; if (px > bxMax) bxMax = px;
    if (py < byMin) byMin = py; if (py > byMax) byMax = py;
    if (pz < bzMin) bzMin = pz; if (pz > bzMax) bzMax = pz;
  }
  const bSpan = Math.max(bxMax - bxMin, byMax - byMin, bzMax - bzMin, 1e-6);
  const margin = bSpan * 0.25;
  const inside = (px, py, pz) =>
    px >= bxMin - margin && px <= bxMax + margin && py >= byMin - margin && py <= byMax + margin && pz >= bzMin - margin && pz <= bzMax + margin;

  const segCount = extPos.length / 6;
  const stride = Math.max(1, Math.ceil(segCount / maxSegments));

  const positions = [];
  const colors = [];
  let zMin = Infinity, zMax = -Infinity;
  for (let i = 0; i < extZ.length; i++) { if (extZ[i] < zMin) zMin = extZ[i]; if (extZ[i] > zMax) zMax = extZ[i]; }
  if (!Number.isFinite(zMin)) { zMin = 0; zMax = 1; }
  const span = Math.max(1e-6, zMax - zMin);
  const cLow = new THREE.Color('#3b82f6');
  const cHigh = new THREE.Color('#fb923c');
  const cTravel = new THREE.Color('#9aa3b2');
  const tmp = new THREE.Color();

  for (let i = 0; i < segCount; i += stride) {
    const o = i * 6;
    positions.push(extPos[o], extPos[o + 1], extPos[o + 2], extPos[o + 3], extPos[o + 4], extPos[o + 5]);
    tmp.copy(cLow).lerp(cHigh, (extZ[i] - zMin) / span);
    colors.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);
  }
  // travels: only if there is room left in the segment budget
  const remaining = maxSegments - positions.length / 6;
  const tSeg = travelPos.length / 6;
  if (remaining > 0 && tSeg > 0) {
    const tStride = Math.max(1, Math.ceil(tSeg / remaining));
    for (let i = 0; i < tSeg; i += tStride) {
      const o = i * 6;
      if (!inside(travelPos[o], travelPos[o + 1], travelPos[o + 2]) || !inside(travelPos[o + 3], travelPos[o + 4], travelPos[o + 5])) continue;
      positions.push(travelPos[o], travelPos[o + 1], travelPos[o + 2], travelPos[o + 3], travelPos[o + 4], travelPos[o + 5]);
      colors.push(cTravel.r, cTravel.g, cTravel.b, cTravel.r, cTravel.g, cTravel.b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

  const stats = {
    layers: layerZ.size,
    extrusionLengthMm: extrudeLen,
    filamentMm: filament,
    segments: positions.length / 6,
    decimated: stride > 1,
    zMin, zMax,
  };
  return { geometry, stats };
}
