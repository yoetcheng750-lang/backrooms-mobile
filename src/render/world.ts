import {
  AmbientLight,
  BoxGeometry,
  Fog,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  Sprite,
  SpriteMaterial,
  SpotLight,
  WebGLRenderer,
} from 'three';
import { CELL_SIZE_METERS, type MazeGrid } from '../logic/maze';
import { bobOffset, type PlayerState } from '../logic/player';
import { makeCarpetTexture, makeCeilingTexture, makeSmilerFace, makeWallTexture } from './textures';
import { createPostFX, type PostFX } from './post';

const WALL_HEIGHT = 3.0;
const EYE_HEIGHT = 1.62;
const LAMP_SPACING = 5;
const STRESS_DISTANCE = 22;

export interface QualityPreset {
  readonly label: string;
  readonly pixelRatio: number;
  readonly lights: number;
  readonly fogFar: number;
}

export const QUALITY_PRESETS: Record<'low' | 'medium' | 'high', QualityPreset> = {
  low: { label: '低', pixelRatio: 1, lights: 2, fogFar: 24 },
  medium: { label: '中', pixelRatio: 1.25, lights: 4, fogFar: 34 },
  high: { label: '高', pixelRatio: 1.5, lights: 6, fogFar: 42 },
};

export type QualityLevel = keyof typeof QUALITY_PRESETS;

export interface EntityView {
  x: number;
  z: number;
  yaw: number;
  mode: string;
}

export interface WorldRender {
  readonly camera: PerspectiveCamera;
  render(state: PlayerState, yaw: number, pitch: number, entity: EntityView, dt: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

interface Lamp {
  x: number;
  z: number;
  flicker: boolean;
}

function isFloor(grid: MazeGrid, gx: number, gy: number): boolean {
  if (gx < 0 || gy < 0 || gx >= grid.w || gy >= grid.h) return false;
  return grid.cells[gy * grid.w + gx] === 1;
}

export function createWorld(
  canvas: HTMLCanvasElement,
  grid: MazeGrid,
  quality: QualityPreset = QUALITY_PRESETS.medium,
): WorldRender {
  const context = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
  });
  if (!context) {
    throw new Error('当前环境无法启用 WebGL 2。请更新 Android System WebView 或用最新版 Chrome 打开游戏。');
  }

  const renderer = new WebGLRenderer({ canvas, context });
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    const details = [
      gl.getProgramInfoLog(program),
      gl.getShaderInfoLog(vertex),
      gl.getShaderInfoLog(fragment),
    ].filter(Boolean).join('\n');
    throw new Error(`WebGL 着色器编译失败。\n${details}`);
  };
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.pixelRatio));
  renderer.setClearColor(0x0a0805, 1);

  const width = canvas.clientWidth || Math.max(1, window.innerWidth) || 640;
  const height = canvas.clientHeight || Math.max(1, window.innerHeight) || 360;
  renderer.setSize(width, height, false);

  const scene = new Scene();
  scene.fog = new Fog(0x120e07, 5, quality.fogFar);

  const camera = new PerspectiveCamera(74, width / Math.max(1, height), 0.08, 64);
  camera.rotation.order = 'YXZ';
  camera.fov = camera.aspect > 1.4 ? 60 : 74;
  scene.add(camera);

  const post: PostFX = createPostFX(width, height);

  // ---- 贴图与材质 ----
  const wallTex = makeWallTexture();
  const carpetTex = makeCarpetTexture();
  const ceilingTex = makeCeilingTexture();

  const wallMat = new MeshLambertMaterial({ map: wallTex });
  const floorMat = new MeshLambertMaterial({ map: carpetTex });
  const ceilMat = new MeshLambertMaterial({ map: ceilingTex });

  // ---- 统计 ----
  let floorCount = 0;
  let wallCount = 0;
  const lamps: Lamp[] = [];

  for (let gy = 0; gy < grid.h; gy += 1) {
    for (let gx = 0; gx < grid.w; gx += 1) {
      if (!isFloor(grid, gx, gy)) continue;
      floorCount += 1;
      if (!isFloor(grid, gx + 1, gy)) wallCount += 1;
      if (!isFloor(grid, gx - 1, gy)) wallCount += 1;
      if (!isFloor(grid, gx, gy + 1)) wallCount += 1;
      if (!isFloor(grid, gx, gy - 1)) wallCount += 1;

      if (gx % LAMP_SPACING === 0 && gy % LAMP_SPACING === 0) {
        lamps.push({
          x: (gx + 0.5) * CELL_SIZE_METERS,
          z: (gy + 0.5) * CELL_SIZE_METERS,
          flicker: (gx * 31 + gy * 17) % 5 === 0,
        });
      }
    }
  }

  const tile = new PlaneGeometry(CELL_SIZE_METERS, CELL_SIZE_METERS);
  const floors = new InstancedMesh(tile, floorMat, floorCount);
  const ceilings = new InstancedMesh(tile, ceilMat, floorCount);
  const wallTile = new PlaneGeometry(CELL_SIZE_METERS, WALL_HEIGHT);
  const walls = new InstancedMesh(wallTile, wallMat, Math.max(1, wallCount));

  const dummy = new Object3D();
  let fi = 0;
  let wi = 0;

  for (let gy = 0; gy < grid.h; gy += 1) {
    for (let gx = 0; gx < grid.w; gx += 1) {
      if (!isFloor(grid, gx, gy)) continue;

      const cx = (gx + 0.5) * CELL_SIZE_METERS;
      const cz = (gy + 0.5) * CELL_SIZE_METERS;

      dummy.position.set(cx, 0, cz);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      floors.setMatrixAt(fi, dummy.matrix);

      dummy.position.set(cx, WALL_HEIGHT, cz);
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.updateMatrix();
      ceilings.setMatrixAt(fi, dummy.matrix);
      fi += 1;

      const edges: Array<{ dx: number; dz: number; rotY: number }> = [
        { dx: 1, dz: 0, rotY: -Math.PI / 2 },
        { dx: -1, dz: 0, rotY: Math.PI / 2 },
        { dx: 0, dz: 1, rotY: Math.PI },
        { dx: 0, dz: -1, rotY: 0 },
      ];

      for (const edge of edges) {
        if (isFloor(grid, gx + edge.dx, gy + edge.dz)) continue;
        dummy.position.set(
          cx + (edge.dx * CELL_SIZE_METERS) / 2,
          WALL_HEIGHT / 2,
          cz + (edge.dz * CELL_SIZE_METERS) / 2,
        );
        dummy.rotation.set(0, edge.rotY, 0);
        dummy.updateMatrix();
        walls.setMatrixAt(wi, dummy.matrix);
        wi += 1;
      }
    }
  }

  floors.instanceMatrix.needsUpdate = true;
  ceilings.instanceMatrix.needsUpdate = true;
  walls.instanceMatrix.needsUpdate = true;

  scene.add(floors, ceilings, walls);

  // ---- 可见灯管（点光源终于有实体对应了）----
  const tubeGeo = new BoxGeometry(2.5, 0.07, 0.16);
  const tubeMat = new MeshBasicMaterial({ color: 0xfff6d8 });
  const tubes = new InstancedMesh(tubeGeo, tubeMat, Math.max(1, lamps.length));
  lamps.forEach((lamp, index) => {
    dummy.position.set(lamp.x, WALL_HEIGHT - 0.06, lamp.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    tubes.setMatrixAt(index, dummy.matrix);
  });
  tubes.instanceMatrix.needsUpdate = true;
  scene.add(tubes);

  // ---- 灯光 ----
  const ambient = new AmbientLight(0x2a2416, 0.55);
  scene.add(ambient);

  const lights: PointLight[] = [];
  for (let i = 0; i < quality.lights; i += 1) {
    const light = new PointLight(0xfff0c0, 0, 15, 2);
    light.position.set(0, WALL_HEIGHT - 0.15, 0);
    scene.add(light);
    lights.push(light);
  }

  // 手电筒：挂在相机上，跟随转向
  const torch = new SpotLight(0xfff1cc, 34, 26, Math.PI / 5.2, 0.6, 1.5);
  torch.position.set(0.16, -0.12, 0.1);
  torch.target.position.set(0, 0, -1);
  camera.add(torch);
  camera.add(torch.target);

  const lampDistances = new Float64Array(Math.max(1, lamps.length));
  const lampOrder: number[] = lamps.map((_, index) => index);

  function placeLights(state: PlayerState): void {
    const n = lamps.length;
    for (let i = 0; i < n; i += 1) {
      const lamp = lamps[i]!;
      lampDistances[i] = (lamp.x - state.x) ** 2 + (lamp.z - state.z) ** 2;
      lampOrder[i] = i;
    }

    lampOrder.sort((a, b) => lampDistances[a]! - lampDistances[b]!);

    for (let i = 0; i < lights.length; i += 1) {
      const light = lights[i]!;
      const index = lampOrder[i];
      if (index === undefined) {
        light.intensity = 0;
        continue;
      }
      const lamp = lamps[index]!;
      light.position.set(lamp.x, WALL_HEIGHT - 0.2, lamp.z);
      let intensity = 16;
      if (lamp.flicker) {
        const pulse = Math.sin(elapsed * 9 + lamp.x * 0.7) * 0.5 + 0.5;
        intensity *= pulse > 0.62 ? 1 : 0.04;
      }
      light.intensity = intensity;
    }
  }

  // ---- 实体：Smiler ----
  // 一团几乎融进黑暗的影子，正面贴一张自己会发光的笑脸，Sprite 永远朝着你。
  const entityGroup = new Group();
  const silhouetteMat = new MeshBasicMaterial({ color: 0x05050a });

  const blobGeo = new IcosahedronGeometry(0.7, 1);
  const blob = new Mesh(blobGeo, silhouetteMat);
  blob.scale.set(1.05, 1.35, 0.85);
  blob.position.y = 1.5;

  const faceTex = makeSmilerFace();
  const faceMat = new SpriteMaterial({
    map: faceTex,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
  const face = new Sprite(faceMat);
  face.scale.set(1.7, 1.7, 1);
  face.position.set(0, 1.55, 0.42);

  entityGroup.add(blob, face);

  entityGroup.visible = false;
  scene.add(entityGroup);

  let elapsed = 0;
  let flickerValue = 1;
  let nextDropout = 4 + Math.random() * 6;

  return {
    camera,
    render(state: PlayerState, yaw: number, pitch: number, entity: EntityView, dt: number) {
      elapsed += dt;

      camera.position.set(state.x, EYE_HEIGHT + bobOffset(state), state.z);
      camera.rotation.set(pitch, -yaw - Math.PI / 2, 0);

      placeLights(state);

      const visible = entity.mode !== 'dormant';
      entityGroup.visible = visible;
      if (visible) {
        // 悬浮 + 轻微起伏，像贴地飘过来
        const bob = Math.sin(elapsed * 3.1) * 0.035;
        entityGroup.position.set(entity.x, bob, entity.z);
        entityGroup.rotation.y = Math.PI / 2 - entity.yaw;
        // 追逐时整团轻微抖动
        if (entity.mode === 'chase' || entity.mode === 'grab') {
          entityGroup.position.x += Math.sin(elapsed * 33) * 0.012;
          entityGroup.position.z += Math.cos(elapsed * 29) * 0.012;
        }
      }

      const dx = entity.x - state.x;
      const dz = entity.z - state.z;
      const dist = Math.hypot(dx, dz);
      const stress = Math.max(0, Math.min(1, 1 - dist / STRESS_DISTANCE));

      nextDropout -= dt;
      if (nextDropout <= 0) {
        nextDropout = 5 + Math.random() * 9;
        flickerValue = 0.22 + Math.random() * 0.24;
      } else {
        flickerValue += (1 - flickerValue) * Math.min(1, dt * 6);
      }
      const breathing = 0.95 + 0.05 * Math.sin(elapsed * 2.3);
      const stressDarken = 1 - stress * 0.2;

      // 离得越近，手电越抖
      const shake = stress * 0.02;
      torch.position.x = 0.16 + Math.sin(elapsed * 21) * shake;
      torch.position.y = -0.12 + Math.cos(elapsed * 17) * shake;

      post.setFlicker(flickerValue * breathing * stressDarken);
      post.setStress(stress);
      post.render(renderer, scene, camera, dt);
    },
    resize(w: number, h: number) {
      if (!(w > 0) || !(h > 0)) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = camera.aspect > 1.4 ? 60 : 74;
      camera.updateProjectionMatrix();
      post.setSize(w, h);
    },
    dispose() {
      tile.dispose();
      wallTile.dispose();
      floors.dispose();
      ceilings.dispose();
      walls.dispose();
      wallTex.dispose();
      carpetTex.dispose();
      ceilingTex.dispose();
      wallMat.dispose();
      floorMat.dispose();
      ceilMat.dispose();
      tubeGeo.dispose();
      tubeMat.dispose();
      tubes.dispose();
      blobGeo.dispose();
      silhouetteMat.dispose();
      faceTex.dispose();
      faceMat.dispose();
      post.dispose();
      renderer.dispose();
    },
  };
}
