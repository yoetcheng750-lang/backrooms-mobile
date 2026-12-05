import {
  AmbientLight,
  BoxGeometry,
  Fog,
  InstancedMesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  SpotLight,
  WebGLRenderer,
} from 'three';
import { CELL_SIZE_METERS, type MazeGrid } from '../logic/maze';
import { bobOffset, type PlayerState } from '../logic/player';
import type { BakedLibrary } from './bakeTextures';
import type { PropDef } from '../logic/level';
import { createBacteria } from './bacteria';
import { createPropView, type PropState, type PropView } from './props';
import { makeCarpetTexture, makeCeilingTexture, makeWallTexture } from './textures';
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
  render(state: PlayerState, yaw: number, pitch: number, entity: EntityView, dt: number, dying?: number): void;
  /** 手电筒开关 */
  toggleTorch?(): boolean;
  /** 更新某个关卡物件的表现 */
  setPropState(id: string, state: PropState): void;
  /** 供电恢复：全部灯管拉满 */
  setPowered(on: boolean): void;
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

export interface WorldInit {
  canvas: HTMLCanvasElement;
  grid: MazeGrid;
  quality?: QualityPreset;
  /** 外部已创建好的 renderer（烘焙阶段复用，避免重复创建 WebGL 上下文） */
  renderer?: WebGLRenderer;
  context?: WebGL2RenderingContext;
  /** 烘焙好的程序化材质 */
  library?: BakedLibrary;
  /** 关卡物件 */
  props?: readonly PropDef[];
}

export function createWorld(init: WorldInit): WorldRender {
  const { canvas, grid, library } = init;
  const quality = init.quality ?? QUALITY_PRESETS.medium;

  let context = init.context;
  if (!context) {
    context = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null ?? undefined;
  }
  if (!context) {
    throw new Error('当前环境无法启用 WebGL 2。请更新 Android System WebView 或用最新版 Chrome 打开游戏。');
  }

  const renderer = init.renderer ?? new WebGLRenderer({ canvas, context });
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
  const wallTex = library ? null : makeWallTexture();
  const carpetTex = library ? null : makeCarpetTexture();
  const ceilingTex = library ? null : makeCeilingTexture();

  const wallMat = new MeshStandardMaterial({
    map: library?.wall.albedo ?? wallTex,
    normalMap: library?.wall.normal,
    roughnessMap: library?.wall.roughness,
    roughness: 1,
    metalness: 0,
  });
  const floorMat = new MeshStandardMaterial({
    map: library?.carpet.albedo ?? carpetTex,
    normalMap: library?.carpet.normal,
    roughnessMap: library?.carpet.roughness,
    roughness: 1,
    metalness: 0,
  });
  const ceilMat = new MeshStandardMaterial({
    map: library?.ceiling.albedo ?? ceilingTex,
    normalMap: library?.ceiling.normal,
    roughnessMap: library?.ceiling.roughness,
    roughness: 1,
    metalness: 0,
  });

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

    const powerFactor = powered ? 1 : 0.55;
    for (let i = 0; i < lights.length; i += 1) {
      const light = lights[i]!;
      const index = lampOrder[i];
      if (index === undefined) {
        light.intensity = 0;
        continue;
      }
      const lamp = lamps[index]!;
      light.position.set(lamp.x, WALL_HEIGHT - 0.2, lamp.z);
      let intensity = 16 * powerFactor;
      if (lamp.flicker) {
        const pulse = Math.sin(elapsed * 9 + lamp.x * 0.7) * 0.5 + 0.5;
        intensity *= pulse > 0.62 ? 1 : 0.04;
      }
      light.intensity = intensity;
    }
  }

  // ---- 关卡物件 ----
  const propViews = new Map<string, PropView>();
  for (const def of init.props ?? []) {
    const view = createPropView(def.kind);
    view.group.position.set(def.x, 0, def.z);
    // 面向地图中心，让箱子正面朝向走廊
    view.group.rotation.y = Math.atan2(-def.x, -def.z);
    scene.add(view.group);
    propViews.set(def.id, view);
  }

  // ---- 实体：Bacteria（瘦长人形，会追人） ----
  const entityModel = createBacteria();
  const entityGroup = entityModel.group;
  entityGroup.visible = false;
  entityGroup.scale.setScalar(1.05);
  scene.add(entityGroup);

  let torchOn = true;
  let powered = false;
  let elapsed = 0;
  let flickerValue = 1;
  let nextDropout = 4 + Math.random() * 6;

  return {
    camera,
    render(state: PlayerState, yaw: number, pitch: number, entity: EntityView, dt: number, dying = 0) {
      elapsed += dt;

      if (dying > 0) {
        // 死亡镜头：被它拽过去，视线强制落在它脸上
        const t = Math.min(1, dying);
        const ease = t * t;
        camera.position.set(
          state.x + (entity.x - state.x) * ease * 0.85,
          EYE_HEIGHT + bobOffset(state) + (1.35 - EYE_HEIGHT) * ease,
          state.z + (entity.z - state.z) * ease * 0.85,
        );
        const faceYaw = Math.atan2(entity.z - camera.position.z, entity.x - camera.position.x);
        camera.rotation.set(
          -0.12 * ease + Math.sin(elapsed * 40) * 0.02 * ease,
          -faceYaw - Math.PI / 2,
          Math.sin(elapsed * 33) * 0.05 * ease,
        );
        camera.fov = 60 + ease * 22;
        camera.updateProjectionMatrix();
      } else {
        camera.position.set(state.x, EYE_HEIGHT + bobOffset(state), state.z);
        camera.rotation.set(pitch, -yaw - Math.PI / 2, 0);
        const baseFov = camera.aspect > 1.4 ? 60 : 74;
        if (Math.abs(camera.fov - baseFov) > 0.01) {
          camera.fov = baseFov;
          camera.updateProjectionMatrix();
        }
      }

      placeLights(state);

      // 除了明确休眠，实体始终参与渲染（之前会莫名消失）
      const visible = entity.mode !== 'dormant';
      entityGroup.visible = visible;
      if (visible) {
        entityGroup.position.set(entity.x, 0, entity.z);
        entityGroup.rotation.y = Math.PI / 2 - entity.yaw;
        const chasing = entity.mode === 'chase' || entity.mode === 'grab';
        // 玩家离得越远，它跑得越快（视觉上步频跟上）
        const speed = chasing ? 5.4 : 1.4;
        entityModel.update(dt, speed, chasing);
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
    setPropState(id: string, state: PropState) {
      propViews.get(id)?.setState(state);
    },
    setPowered(on: boolean) {
      powered = on;
    },
    toggleTorch() {
      torchOn = !torchOn;
      torch.intensity = torchOn ? 34 : 0;
      return torchOn;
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
      wallTex?.dispose();
      carpetTex?.dispose();
      ceilingTex?.dispose();
      wallMat.dispose();
      floorMat.dispose();
      ceilMat.dispose();
      tubeGeo.dispose();
      tubeMat.dispose();
      tubes.dispose();
      entityModel.dispose();
      for (const view of propViews.values()) view.dispose();
      propViews.clear();
      post.dispose();
      renderer.dispose();
    },
  };
}
