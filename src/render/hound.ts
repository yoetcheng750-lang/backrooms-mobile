import {
  AnimationMixer, Box3, CapsuleGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, type AnimationAction,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MODEL_URL = `${import.meta.env.BASE_URL}models/hound.glb`;

function disposeModel(root: Group): void {
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) material.dispose();
  });
}

export function createHound(onModel: (ready: boolean) => void) {
  const group = new Group();
  const fallback = new Group();
  const coat = new MeshStandardMaterial({ color: 0x463631, roughness: 0.94 });
  const sphere = new SphereGeometry(1, 12, 8);
  const capsule = new CapsuleGeometry(0.075, 0.33, 4, 8);
  function shape(x: number, y: number, z: number, sx: number, sy: number, sz: number) {
    const mesh = new Mesh(sphere, coat);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    fallback.add(mesh);
  }
  shape(0, 0.6, 0, 0.18, 0.21, 0.55);
  shape(0, 0.75, 0.43, 0.15, 0.17, 0.23);
  shape(0, 0.66, 0.61, 0.10, 0.08, 0.17);
  shape(0, 0.47, -0.52, 0.08, 0.15, 0.23);
  for (const x of [-0.1, 0.1]) shape(x, 0.91, 0.38, 0.055, 0.13, 0.065);
  const legs = [-0.12, 0.12].flatMap(x => [-0.33, 0.3].map(z => {
    const mesh = new Mesh(capsule, coat);
    mesh.position.set(0, -0.19, 0);
    const pivot = new Group();
    pivot.position.set(x, 0.46, z);
    pivot.add(mesh);
    fallback.add(pivot);
    return pivot;
  }));
  fallback.rotation.y = Math.PI;
  group.add(fallback);

  const loader = new AbortController();
  let model: Group | undefined;
  let mixer: AnimationMixer | undefined;
  let action: AnimationAction | undefined;
  let clips = new Map<string, AnimationAction>();
  let gait = 0;
  onModel(false);
  void (async () => {
    let incoming: Group | undefined;
    try {
      const response = await fetch(MODEL_URL, { signal: loader.signal });
      if (!response.ok) throw new Error(`Hound GLB HTTP ${response.status}`);
      const asset = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
      incoming = asset.scene;
      loader.signal.throwIfAborted();
      const bounds = new Box3().setFromObject(incoming);
      const height = bounds.max.y - bounds.min.y;
      if (!Number.isFinite(height) || height <= 0) throw new Error('Invalid hound bounds');
      incoming.scale.setScalar(1.08 / height);
      incoming.position.y = -bounds.min.y * incoming.scale.y;
      // The asset faces +Z. The game's entity groups face -Z.
      incoming.rotation.y = Math.PI;
      incoming.traverse(node => {
        if (node instanceof Mesh) {
          node.castShadow = node.receiveShadow = true;
          if (node.material instanceof MeshStandardMaterial) {
            node.material.color.setHex(0x887062);
            node.material.roughness = 0.86;
          }
        }
      });
      const animation = new AnimationMixer(incoming);
      clips = new Map(asset.animations.map(clip => [clip.name.toLowerCase(), animation.clipAction(clip)]));
      if (!clips.has('run') || !clips.has('walk') || !clips.has('idle')) throw new Error('Hound GLB missing a gait');
      mixer = animation;
      model = incoming;
      group.remove(fallback);
      group.add(model);
      onModel(true);
    } catch (error) {
      if (incoming && incoming !== model) disposeModel(incoming);
      if (!loader.signal.aborted) console.warn('猎犬 GLB 加载失败，使用备用模型', error);
    }
  })();

  return {
    group,
    update(dt: number, speed: number, chasing: boolean, grasp: number) {
      group.scale.setScalar(1 + grasp * 0.16);
      if (mixer) {
        const next = clips.get(grasp > 0.3 || speed > 3.1 ? 'run' : speed > 0.12 ? 'walk' : 'idle')!;
        if (next !== action) {
          next.reset().setEffectiveWeight(1).fadeIn(0.16).play();
          action?.fadeOut(0.16);
          action = next;
        }
        next.setEffectiveTimeScale(next === clips.get('idle') ? 1 : Math.max(0.7, Math.min(1.35, speed / (chasing ? 4.4 : 1.5))));
        mixer.update(dt);
      } else {
        gait = (gait + dt * (4 + speed * 3)) % (Math.PI * 2);
        legs.forEach((leg, index) => {
          leg.rotation.x = Math.sin(gait + (index === 0 || index === 3 ? 0 : Math.PI)) * Math.min(0.65, speed * 0.2);
        });
      }
    },
    dispose() {
      loader.abort();
      mixer?.stopAllAction();
      if (model) {
        mixer?.uncacheRoot(model);
        disposeModel(model);
      }
      coat.dispose();
      sphere.dispose();
      capsule.dispose();
      group.clear();
    },
  };
}
