import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { loadModel, disposeObject } from './loadModel.js';
import { setupStudio, frameBox } from './studio.js';
import { api } from '../api.js';

/**
 * Interactive 3D viewer bound to a <canvas>: loads a file, frames it, adds a
 * mm grid, and renders on demand with OrbitControls.
 */
export class ModelViewer {
  constructor(canvas, { onInfo } = {}) {
    this.canvas = canvas;
    this.onInfo = onInfo;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 5000);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.addEventListener('change', () => this.invalidate());
    setupStudio(this.renderer, this.scene);
    this.model = null;
    this.grid = null;
    this.dirty = true;
    this.running = false;
    this.token = 0;

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement || canvas);
    this.resize();
    this.loop = this.loop.bind(this);
    this.running = true;
    requestAnimationFrame(this.loop);
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent ? parent.clientWidth : this.canvas.clientWidth);
    const h = Math.max(1, parent ? parent.clientHeight : this.canvas.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  invalidate() { this.dirty = true; }

  loop() {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    if (!this.dirty && !this.controls.enableDamping) return;
    this.controls.update();
    if (this.dirty) {
      this.renderer.render(this.scene, this.camera);
      this.dirty = false;
    }
  }

  clear() {
    if (this.model) { this.scene.remove(this.model); disposeObject(this.model); this.model = null; }
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); this.grid = null; }
    this.invalidate();
  }

  async show(item) {
    const token = ++this.token;
    this.clear();
    if (!item || !item.previewable) return null;
    const { data } = await api.readFile(item.path);
    if (token !== this.token) return null; // superseded
    let obj;
    try {
      obj = await loadModel(item, data);
    } catch (err) {
      if (this.onInfo) this.onInfo({ error: String(err && err.message || err) });
      return null;
    }
    if (token !== this.token) { disposeObject(obj); return null; }
    this.model = obj;
    this.scene.add(obj);
    const box = new THREE.Box3().setFromObject(obj);
    this.addGrid(box);
    const isLines = item.kind === 'toolpath';
    const { size } = frameBox(this.camera, box, {
      dir: isLines ? [0.9, 1.15, 1.0] : [1, 0.72, 1.25],
      fill: 1.1,
      aspect: this.camera.aspect,
    });
    this.controls.target.copy(box.getCenter(new THREE.Vector3()));
    this.controls.maxDistance = Math.max(size.length() * 6, 10);
    this.controls.minDistance = Math.max(size.length() * 0.15, 0.05);
    this.controls.update();
    this.invalidate();
    if (this.onInfo) this.onInfo({ info: obj.userData });
    return obj.userData;
  }

  addGrid(box) {
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.z) || 10;
    // choose a cell size that is a "nice" number: 1, 2, 5, 10, 20, 50, 100 mm
    const target = maxDim / 10;
    const pow = Math.pow(10, Math.floor(Math.log10(Math.max(target, 1e-6))));
    const candidates = [1, 2, 5, 10].map((m) => m * pow);
    let cell = candidates[0];
    for (const c of candidates) if (c <= target) cell = c;
    const extent = Math.ceil((maxDim * 1.6) / cell) * cell;
    const divisions = Math.round(extent / cell);
    const grid = new THREE.GridHelper(extent, divisions, 0x8a94a6, 0xb4bcc8);
    grid.material.transparent = true;
    grid.material.opacity = 0.35;
    grid.position.y = box.min.y - maxDim * 0.02;
    grid.userData.cell = cell;
    this.grid = grid;
    this.scene.add(grid);
    return cell;
  }

  dispose() {
    this.running = false;
    this.token++;
    this.ro.disconnect();
    this.clear();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
