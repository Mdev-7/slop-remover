import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { AMFLoader } from 'three/examples/jsm/loaders/AMFLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildGcodeGeometry } from './gcode.js';

/** Clay colour used for files that carry no colour information of their own. */
export const DEFAULT_COLOR = '#a9b4c6';

/**
 * Parse a 3D-printer file into a THREE.Object3D.
 * The returned object is centred on the origin, Y-up, with
 * `userData = { triangles, parts, dims:{x,y,z} (mm, in file orientation), stats }`.
 */
export async function loadModel(item, arrayBuffer, opts = {}) {
  const ext = item.ext;
  let root = new THREE.Group();
  let stats = {};

  if (ext === 'stl') {
    let geo = new STLLoader().parse(arrayBuffer);
    if (!geo.attributes.position || geo.attributes.position.count === 0) throw new Error('STL contains no triangles');
    // STL only has per-face normals; creased normals keep hard edges but smooth curved surfaces
    geo = toCreasedNormals(geo, Math.PI / 5);
    root.add(new THREE.Mesh(geo, defaultMaterial(geo)));
  } else if (ext === '3mf') {
    const group = new ThreeMFLoader().parse(arrayBuffer);
    standardize(group, null);
    root.add(group);
  } else if (ext === 'obj') {
    const text = new TextDecoder().decode(arrayBuffer);
    const group = new OBJLoader().parse(text);
    standardize(group, DEFAULT_COLOR);
    root.add(group);
  } else if (ext === 'ply') {
    const text = new TextDecoder().decode(arrayBuffer);
    let geo = new PLYLoader().parse(text);
    if (!geo.attributes.position || geo.attributes.position.count === 0) throw new Error('PLY contains no vertices');
    if (!geo.attributes.normal) {
      geo = mergeVertices(geo);
      geo.computeVertexNormals();
    }
    root.add(new THREE.Mesh(geo, defaultMaterial(geo)));
  } else if (ext === 'amf') {
    // AMFLoader takes the raw buffer (handles both plain and zipped AMF)
    const group = new AMFLoader().parse(arrayBuffer);
    standardize(group, DEFAULT_COLOR);
    root.add(group);
  } else if (item.kind === 'toolpath' && ext !== 'bgcode') {
    const text = new TextDecoder().decode(arrayBuffer);
    const { geometry, stats: gs } = buildGcodeGeometry(text, opts.gcodeOptions);
    if (geometry.attributes.position.count === 0) throw new Error('G-code contains no extrusion moves');
    stats = gs;
    root.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true })));
  } else {
    throw new Error(`No preview available for .${ext}`);
  }

  // 3D-printer formats are usually Z-up; three.js is Y-up.
  if (item.zUp) root.rotation.x = -Math.PI / 2;
  root.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) throw new Error('Model has no geometry');
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  // shift so the object is centred at origin (in world space)
  root.position.sub(center);

  // dims in the file's own orientation (X × Y × Z), i.e. before the Z-up→Y-up rotation
  const dims = item.zUp ? { x: size.x, y: size.z, z: size.y } : { x: size.x, y: size.y, z: size.z };

  let triangles = 0;
  let parts = 0;
  root.traverse((o) => {
    if (o.isMesh) {
      parts += 1;
      const g = o.geometry;
      triangles += g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
      if (!g.attributes.normal) g.computeVertexNormals();
    } else if (o.isLineSegments) {
      parts += 1;
    }
  });

  root.userData = { triangles: Math.round(triangles), parts, dims, stats, size: size.length() };
  return root;
}

function defaultMaterial(geometry) {
  const hasColors = !!(geometry.attributes && geometry.attributes.color);
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(hasColors ? '#ffffff' : DEFAULT_COLOR),
    vertexColors: hasColors,
    roughness: 0.55,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
}

/**
 * Convert whatever the loader produced into MeshStandardMaterial (so the
 * environment lighting works), preserving colours from the file.
 * If `defaultColor` is given, pure-white materials are replaced by it.
 */
function standardize(group, defaultColor) {
  const cache = new Map();
  group.traverse((o) => {
    if (!o.isMesh) return;
    const convert = (mat) => {
      if (cache.has(mat)) return cache.get(mat);
      let color = mat && mat.color ? mat.color.clone() : new THREE.Color(DEFAULT_COLOR);
      if (defaultColor && color.getHex() === 0xffffff) color = new THREE.Color(defaultColor);
      const vertexColors = !!(mat && mat.vertexColors) || !!(o.geometry.attributes && o.geometry.attributes.color);
      const std = new THREE.MeshStandardMaterial({
        color, vertexColors, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide,
        flatShading: !!(mat && mat.flatShading),
      });
      if (mat && mat.map) { std.map = mat.map; std.color = new THREE.Color('#ffffff'); }
      cache.set(mat, std);
      return std;
    };
    o.material = Array.isArray(o.material) ? o.material.map(convert) : convert(o.material);
  });
}

export function disposeObject(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) { if (m.map) m.map.dispose(); m.dispose(); }
  });
}
