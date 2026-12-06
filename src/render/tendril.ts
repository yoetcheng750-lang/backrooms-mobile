import { Box3, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DEFAULT_ENTITY } from '../logic/entity';
import { createBacteria } from './bacteria';

const HEIGHT = 2.48;
const UPRIGHT_TILT = 0.23;
const MODEL_URL = `${import.meta.env.BASE_URL}models/tendril.glb`;

function release(root: Group): void {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    materials.forEach((material) => material.dispose());
  });
}

/** The original model leans toward local -Z. Register subtle, grounded motion once on load. */
export function prepareTendril(model: Group) {
  model.updateMatrixWorld(true);
  const original = new Box3().setFromObject(model, true);
  const height = original.max.y - original.min.y;
  if (!Number.isFinite(height) || height <= 0) throw new Error('实体模型高度无效');
  const foot = new Vector3();
  const point = new Vector3();
  let count = 0;
  const meshes: Mesh[] = [];
  model.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const pos = node.geometry.getAttribute('position');
    if (!pos) return;
    const sway = new Float32Array(pos.count * 3);
    const reach = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i += 1) {
      point.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(node.matrixWorld);
      const t = (point.y - original.min.y) / height;
      if (t < 0.08) {
        foot.add(point);
        count += 1;
      }
      const weight = Math.max(0, (t - 0.1) / 0.9) ** 1.35;
      sway[i * 3] = 0.17 * weight;
      sway[i * 3 + 2] = pos.getX(i) * 0.12 * weight;
      reach[i * 3 + 2] = -0.17 * weight;
    }
    node.geometry.morphAttributes.position = [new Float32BufferAttribute(sway, 3), new Float32BufferAttribute(reach, 3)];
    node.geometry.morphTargetsRelative = true;
    node.updateMorphTargets();
    node.castShadow = node.receiveShadow = true;
    if (node.material instanceof MeshStandardMaterial) {
      node.material.color.setHex(0x332a23);
      node.material.roughness = 0.86;
      node.material.metalness = 0.03;
    }
    meshes.push(node);
  });
  if (!meshes.length || !count) throw new Error('实体模型缺少网格或落脚点');
  foot.multiplyScalar(1 / count);

  const pivot = new Group();
  model.position.set(-foot.x, -original.min.y, -foot.z);
  pivot.rotation.x = UPRIGHT_TILT;
  pivot.add(model);
  const bounds = new Box3().setFromObject(pivot, true);
  const scale = HEIGHT / (bounds.max.y - bounds.min.y);
  pivot.scale.setScalar(scale);
  pivot.position.y = -bounds.min.y * scale;

  return {
    pivot,
    animate(phase: number, effort: number, chasing: boolean) {
      for (const mesh of meshes) {
        mesh.morphTargetInfluences![0] = Math.sin(phase) * (0.08 + effort * 0.65);
        mesh.morphTargetInfluences![1] = (chasing ? 0.45 : 0.05) + Math.sin(phase * 2) * effort * 0.22;
      }
    },
  };
}

export function createTendril(onModel: (loaded: boolean) => void) {
  const group = new Group();
  const fallback = createBacteria();
  fallback.group.rotation.y = Math.PI;
  group.add(fallback.group);
  fallback.group.traverse((node) => {
    if (node instanceof Mesh) node.castShadow = node.receiveShadow = true;
  });
  const load = new AbortController();
  let model: Group | undefined;
  let view: ReturnType<typeof prepareTendril> | undefined;
  let phase = 0;
  onModel(false);
  void (async () => {
    let incoming: Group | undefined;
    try {
      const response = await fetch(MODEL_URL, { signal: load.signal });
      if (!response.ok) throw new Error(`GLB HTTP ${response.status}`);
      incoming = (await new GLTFLoader().parseAsync(await response.arrayBuffer(), '')).scene;
      load.signal.throwIfAborted();
      const prepared = prepareTendril(incoming);
      model = incoming;
      view = prepared;
      group.remove(fallback.group);
      fallback.dispose();
      group.add(view.pivot);
      onModel(true);
    } catch (error) {
      if (incoming && incoming !== model) release(incoming);
      if (!load.signal.aborted) console.warn('实体 GLB 加载失败，使用程序模型', error);
    }
  })();

  return {
    group,
    update(dt: number, speed: number, chasing: boolean) {
      const effort = Math.min(1, speed / DEFAULT_ENTITY.chaseSpeed);
      phase += dt * (1.8 + speed * 2.05);
      if (view) view.animate(phase, effort, chasing);
      else fallback.update(dt, speed, chasing && speed > 0.12);
    },
    dispose() {
      load.abort();
      if (model) release(model);
      else fallback.dispose();
      group.clear();
    },
  };
}
