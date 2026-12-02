import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * Lighting / environment shared by the thumbnail renderer and the big viewer:
 * a soft studio look (room environment + key/fill/rim lights).
 */
export function setupStudio(renderer, scene) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.9;
  pmrem.dispose();

  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(1.5, 2.2, 1.8);
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.5);
  fill.position.set(-2, 0.6, -1);
  const rim = new THREE.DirectionalLight(0xffffff, 0.5);
  rim.position.set(-0.5, 1.2, -2.5);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.35);
  scene.add(key, fill, rim, hemi);
  return { envTex, lights: [key, fill, rim, hemi] };
}

/** Position `camera` so `box` fills the frame from a pleasant 3/4 angle. */
export function frameBox(camera, box, { dir = [1, 0.8, 1.25], fill = 1.2, aspect = 1 } = {}) {
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const fov = THREE.MathUtils.degToRad(camera.fov);
  // account for the narrower of the two view-plane dimensions
  const halfAngle = Math.atan(Math.tan(fov / 2) * Math.min(1, aspect));
  const dist = (maxDim / 2) / Math.tan(halfAngle) * fill;
  const d = new THREE.Vector3(...dir).normalize();
  camera.position.copy(center).addScaledVector(d, dist);
  camera.near = Math.max(dist / 200, 0.001);
  camera.far = dist * 20;
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  return { center, size, dist };
}
