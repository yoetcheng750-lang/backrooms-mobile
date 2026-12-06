import { Box3, Float32BufferAttribute, Group, MathUtils, Mesh, MeshStandardMaterial, Vector3 } from 'three';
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

/** Register separate gait, forward appendage and grab targets on the supplied static GLB. */
export function prepareTendril(model: Group) {
  model.updateMatrixWorld(true);
  const original = new Box3().setFromObject(model, true);
  const height = original.max.y - original.min.y;
  if (!Number.isFinite(height) || height <= 0) throw new Error('实体模型高度无效');
  const foot = new Vector3();
  const point = new Vector3();
  let count = 0;
  const meshes: Mesh[] = [];
  const soles = [Infinity, Infinity];
  const sinTilt = Math.sin(UPRIGHT_TILT);
  const cosTilt = Math.cos(UPRIGHT_TILT);
  model.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const pos = node.geometry.getAttribute('position');
    if (!pos) return;
    meshes.push(node);
    for (let i = 0; i < pos.count; i += 1) {
      point.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(node.matrixWorld);
      if (point.y > original.min.y + height * 0.15) continue;
      const side = point.x < 0 ? 0 : 1;
      soles[side] = Math.min(soles[side]!, point.y * cosTilt - point.z * sinTilt);
    }
  });
  const floor = Math.min(...soles);
  for (const node of meshes) {
    const pos = node.geometry.getAttribute('position');
    const targets = Array.from({ length: 6 }, () => new Float32BufferAttribute(new Float32Array(pos.count * 3), 3));
    const [torso, arms, stride, leftFoot, rightFoot, reach] = targets as [Float32BufferAttribute, Float32BufferAttribute,
      Float32BufferAttribute, Float32BufferAttribute, Float32BufferAttribute, Float32BufferAttribute];
    for (let i = 0; i < pos.count; i += 1) {
      point.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(node.matrixWorld);
      const t = (point.y - original.min.y) / height;
      if (t < 0.08) {
        foot.add(point);
        count += 1;
      }
      const upper = MathUtils.smoothstep(t, 0.16, 0.95);
      const lower = 1 - MathUtils.smoothstep(t, 0.1, 0.77);
      const front = MathUtils.smoothstep(-point.z, 0.32, 1.17) * (1 - MathUtils.smoothstep(t, 0.51, 0.84));
      const footWeight = lower * MathUtils.smoothstep(point.z, 0.04, 0.48);
      const side = Math.tanh(point.x * 7);
      const sole = soles[point.x < 0 ? 0 : 1]!;
      if (Number.isFinite(sole) && sole > floor) {
        const grounding = (1 - MathUtils.smoothstep(t, 0.15, 0.48)) * MathUtils.smoothstep(point.z, 0.1, 0.55);
        pos.setY(i, pos.getY(i) - grounding * (sole - floor) / cosTilt);
      }
      torso.setXYZ(i, 0.15 * upper, 0, point.x * 0.13 * upper);
      arms.setXYZ(i, 0.17 * front, 0.27 * side * front, 0.64 * side * front);
      const step = 0.54 * side * footWeight;
      stride.setXYZ(i, 0, step * sinTilt / cosTilt, step);
      leftFoot.setY(i, 0.29 * footWeight * Math.max(0, -side));
      rightFoot.setY(i, 0.29 * footWeight * Math.max(0, side));
      reach.setXYZ(i, 0.36 * side * front, 0.94 * front, -1.02 * front - 0.14 * upper);
    }
    pos.needsUpdate = true;
    node.geometry.morphAttributes.position = targets;
    node.geometry.morphTargetsRelative = true;
    node.updateMorphTargets();
    node.castShadow = node.receiveShadow = true;
    if (node.material instanceof MeshStandardMaterial) {
      node.material.color.setHex(0x594c39);
      node.material.roughness = 0.86;
      node.material.metalness = 0.03;
    }
  }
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
    animate(phase: number, effort: number, chasing: boolean, grasp = 0) {
      const swing = Math.sin(phase);
      const gait = effort * (1 - grasp);
      for (const mesh of meshes) {
        const weights = mesh.morphTargetInfluences!;
        weights[0] = swing * (0.11 + gait * 0.56);
        weights[1] = swing * gait * (chasing ? 1 : 0.72);
        weights[2] = -swing * gait;
        weights[3] = Math.max(0, swing) * gait;
        weights[4] = Math.max(0, -swing) * gait;
        weights[5] = grasp + (chasing ? 0.16 : 0) * (1 - grasp);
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
    update(dt: number, speed: number, chasing: boolean, grasp: number) {
      const effort = speed > 0.08 ? 0.23 + 0.77 * Math.min(1, speed / DEFAULT_ENTITY.chaseSpeed) : 0;
      phase = (phase + dt * (1.7 + speed * 1.85)) % (Math.PI * 2);
      if (view) view.animate(phase, effort, chasing, grasp);
      else fallback.update(dt, speed, chasing && speed > 0.12, grasp);
    },
    dispose() {
      load.abort();
      if (model) release(model);
      else fallback.dispose();
      group.clear();
    },
  };
}
