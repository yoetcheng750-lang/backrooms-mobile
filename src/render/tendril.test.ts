import { readFileSync } from 'node:fs';
import { Box3, Mesh } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, it } from 'vitest';
import { prepareTendril } from './tendril';

it('交付的 GLB 贴地并具有由位移驱动的形变', async () => {
  const bytes = readFileSync(new URL('../../public/models/tendril.glb', import.meta.url));
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const view = prepareTendril(gltf.scene);
  const neutral = new Box3().setFromObject(view.pivot, true);
  expect(neutral.min.y).toBeCloseTo(0, 4);
  expect(neutral.max.y).toBeCloseTo(2.48, 4);
  view.animate(Math.PI / 2, 1, true);
  const active = new Box3().setFromObject(view.pivot, true);
  expect(active.min.y).toBeCloseTo(0, 3);
  const mesh = gltf.scene.getObjectByProperty('isMesh', true) as Mesh;
  expect(mesh.morphTargetInfluences?.[0]).toBeGreaterThan(0.6);
  expect(mesh.morphTargetInfluences?.[1]).toBeGreaterThan(0.4);
  expect(mesh.morphTargetInfluences?.[3]).toBeGreaterThan(0.9);
  expect(mesh.morphTargetInfluences?.[4]).toBe(0);
  view.animate(3 * Math.PI / 2, 1, true);
  expect(mesh.morphTargetInfluences?.[3]).toBe(0);
  expect(mesh.morphTargetInfluences?.[4]).toBeGreaterThan(0.9);
  view.animate(0, 0, true, 1);
  expect(mesh.morphTargetInfluences?.[5]).toBe(1);
  expect(new Box3().setFromObject(view.pivot, true).min.z).toBeLessThan(neutral.min.z - 0.5);
});
