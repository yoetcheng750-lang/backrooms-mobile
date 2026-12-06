import {
  ACESFilmicToneMapping,
  CanvasTexture,
  DoubleSide,
  HemisphereLight,
  BoxGeometry,
  Fog,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  SpotLight,
  type WebGLRenderer,
} from 'three';
import { CELL_SIZE_METERS, type MazeGrid } from '../logic/maze';
import { bobOffset, type PlayerState } from '../logic/player';
import type { BakedLibrary } from './bakeTextures';
import type { PropDef } from '../logic/level';
import { createTendril } from './tendril';
import { createDoorway, createDoorwayBacking, DOOR_FRAME_WIDTH } from './doorway';
import { createPropView, type PropState, type PropView } from './props';
import { makeCarpetTexture, makeCeilingTexture, makeWallTexture } from './textures';
import { createPostFX } from './post';
import { createRenderDevice } from './device';
import { QUALITY_PRESETS, renderSize, type QualityPreset } from './quality';
import { countWalls } from '../logic/hearing';

const WALL_HEIGHT = 3.0;
const EYE_HEIGHT = 1.62;
const STRESS_DISTANCE = 22;
const TORCH_INTENSITY = 48;
const EDGES = [
  { dx: 1, dz: 0, rotY: -Math.PI / 2 }, { dx: -1, dz: 0, rotY: Math.PI / 2 },
  { dx: 0, dz: 1, rotY: Math.PI }, { dx: 0, dz: -1, rotY: 0 },
] as const;

export interface EntityView {
  x: number;
  z: number;
  yaw: number;
  mode: string;
}

export interface WorldRender {
  readonly camera: PerspectiveCamera;
  setQuality(preset: QualityPreset, textures: BakedLibrary): void;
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
  lengthwise: boolean;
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
  let quality = init.quality ?? QUALITY_PRESETS.medium;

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

  const renderer = init.renderer ?? createRenderDevice(canvas, context);
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x201c13, 1);
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  const bufferLimit = Math.min(renderer.capabilities.maxTextureSize, context.getParameter(context.MAX_RENDERBUFFER_SIZE));


  let width = canvas.clientWidth || Math.max(1, window.innerWidth);
  let height = canvas.clientHeight || Math.max(1, window.innerHeight);

  const scene = new Scene();
  const fog = new Fog(0x201c13, 7, quality.fogFar);
  scene.fog = fog;

  const camera = new PerspectiveCamera(74, width / Math.max(1, height), 0.08, 64);
  camera.rotation.order = 'YXZ';
  camera.fov = camera.aspect > 1.4 ? 60 : 74;
  scene.add(camera);

  const post = createPostFX(renderer);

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

  const propDefs = init.props ?? [];
  const exit = propDefs.find((prop) => prop.kind === 'exit' && prop.wall);
  const opening = exit?.wall;
  const doorway = opening ? new Mesh(createDoorway(WALL_HEIGHT), wallMat) : undefined;
  const backing = opening ? new Mesh(createDoorwayBacking(), new MeshBasicMaterial({ color: 0x0c0a08 })) : undefined;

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

      const rowCorridor = isFloor(grid, gx - 1, gy) && isFloor(grid, gx + 1, gy);
      const columnCorridor = isFloor(grid, gx, gy - 1) && isFloor(grid, gx, gy + 1);
      const rowLight = rowCorridor && (gx + gy * 2) % 4 === 0;
      const columnLight = columnCorridor && (gy + gx * 2 + 1) % 4 === 0;
      if (rowLight || columnLight || (gx === grid.spawn.x && gy === grid.spawn.y)) {
        lamps.push({
          x: (gx + 0.5) * CELL_SIZE_METERS,
          z: (gy + 0.5) * CELL_SIZE_METERS,
          flicker: (gx * 31 + gy * 17) % 13 === 0,
          lengthwise: !rowCorridor && columnCorridor,
        });
      }
    }
  }

  const tile = new PlaneGeometry(CELL_SIZE_METERS, CELL_SIZE_METERS);
  const floors = new InstancedMesh(tile, floorMat, floorCount);
  const ceilings = new InstancedMesh(tile, ceilMat, floorCount);
  const wallTile = new PlaneGeometry(CELL_SIZE_METERS, WALL_HEIGHT);
  const walls = new InstancedMesh(wallTile, wallMat, wallCount - Number(!!opening));
  wallMat.shadowSide = DoubleSide;
  const trimGeo = new BoxGeometry(CELL_SIZE_METERS, 0.11, 0.036);
  const trimMat = new MeshStandardMaterial({ color: 0x4e4330, roughness: 0.78 });
  const trims = new InstancedMesh(trimGeo, trimMat, wallCount + Number(!!opening));

  const dummy = new Object3D();
  const tint = wallMat.color.clone();
  const baseTint = wallMat.color.clone().setHex(0xfff9ec);

  let fi = 0;
  let wi = 0;
  let ti = 0;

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
      const sides = EDGES.filter(({ dx, dz }) => !isFloor(grid, gx + dx, gy + dz)).length;
      const shade = 0.96 - sides * 0.052 - ((gx * 17 + gy * 37) % 7) * 0.012;
      floors.setColorAt(fi, tint.copy(baseTint).multiplyScalar(shade));

      dummy.position.set(cx, WALL_HEIGHT, cz);
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.updateMatrix();
      ceilings.setMatrixAt(fi, dummy.matrix);
      ceilings.setColorAt(fi, tint.copy(baseTint).multiplyScalar(0.92 - sides * 0.038));
      fi += 1;

      for (const edge of EDGES) {
        if (isFloor(grid, gx + edge.dx, gy + edge.dz)) continue;
        if (opening?.gx === gx && opening.gy === gy && opening.dx === edge.dx && opening.dz === edge.dz && doorway && backing) {
          doorway.position.set(cx + edge.dx * CELL_SIZE_METERS / 2, 0, cz + edge.dz * CELL_SIZE_METERS / 2);
          doorway.rotation.y = edge.rotY;
          backing.position.copy(doorway.position);
          backing.position.x += edge.dx * 0.36;
          backing.position.y = 1.12;
          backing.position.z += edge.dz * 0.36;
          backing.rotation.y = edge.rotY;
          const trimLength = (CELL_SIZE_METERS - DOOR_FRAME_WIDTH) / 2;
          for (const side of [-1, 1]) {
            const shift = side * (DOOR_FRAME_WIDTH + trimLength) / 2;
            dummy.position.set(doorway.position.x - edge.dx * 0.017 + Math.cos(edge.rotY) * shift, 0.055,
              doorway.position.z - edge.dz * 0.017 - Math.sin(edge.rotY) * shift);
            dummy.rotation.set(0, edge.rotY, 0);
            dummy.scale.x = trimLength / CELL_SIZE_METERS;
            dummy.updateMatrix();
            trims.setMatrixAt(ti++, dummy.matrix);
          }
          dummy.scale.x = 1;
          scene.add(doorway, backing);
          continue;
        }
        dummy.position.set(
          cx + (edge.dx * CELL_SIZE_METERS) / 2,
          WALL_HEIGHT / 2,
          cz + (edge.dz * CELL_SIZE_METERS) / 2,
        );
        dummy.rotation.set(0, edge.rotY, 0);
        dummy.updateMatrix();
        walls.setMatrixAt(wi, dummy.matrix);
        const shade = 1 - ((gx * 23 + gy * 41 + wi) % 11) * 0.015;
        walls.setColorAt(wi, tint.copy(baseTint).multiplyScalar(shade));
        dummy.position.set(cx + edge.dx * (CELL_SIZE_METERS / 2 - 0.017), 0.055,
                           cz + edge.dz * (CELL_SIZE_METERS / 2 - 0.017));
        dummy.updateMatrix();
        trims.setMatrixAt(ti++, dummy.matrix);
        wi += 1;
      }
    }
  }

  floors.instanceMatrix.needsUpdate = true;
  ceilings.instanceMatrix.needsUpdate = true;
  walls.instanceMatrix.needsUpdate = true;

  scene.add(floors, ceilings, walls, trims);

  const housingGeo = new BoxGeometry(1.65, 0.11, 0.65);
  const glassGeo = new PlaneGeometry(1.48, 0.49);
  const housingMat = new MeshStandardMaterial({ color: 0x8b8979, roughness: 0.69, metalness: 0.12 });
  const glassMat = new MeshBasicMaterial({ color: 0xffe6b0, map: library?.lamp.albedo });
  const housings = new InstancedMesh(housingGeo, housingMat, lamps.length);
  const glasses = new InstancedMesh(glassGeo, glassMat, lamps.length);
  lamps.forEach((lamp, index) => {
    const rotation = lamp.lengthwise ? Math.PI / 2 : 0;
    dummy.position.set(lamp.x, WALL_HEIGHT - 0.06, lamp.z);
    dummy.rotation.set(0, rotation, 0);
    dummy.updateMatrix();
    housings.setMatrixAt(index, dummy.matrix);
    dummy.position.y -= 0.057;
    dummy.rotation.set(Math.PI / 2, rotation, 0, 'YXZ');
    dummy.updateMatrix();
    glasses.setMatrixAt(index, dummy.matrix);
  });
  scene.add(housings, glasses);

  const ambient = new HemisphereLight(0xffecc6, 0x655839, 0.68);
  scene.add(ambient);

  const lights = Array.from({ length: QUALITY_PRESETS.high.lights }, () =>
    new PointLight(0xffedc4, 0, 12, 2));
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 64;
  const shadowContext = shadowCanvas.getContext('2d');
  if (shadowContext) {
    const gradient = shadowContext.createRadialGradient(32, 32, 2, 32, 32, 31);
    gradient.addColorStop(0, 'rgba(0,0,0,.72)');
    gradient.addColorStop(0.45, 'rgba(0,0,0,.4)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    shadowContext.fillStyle = gradient;
    shadowContext.fillRect(0, 0, 64, 64);
  }
  const shadowTexture = new CanvasTexture(shadowCanvas);
  const contactMat = new MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false, color: 0x0a0805 });
  const contactGeo = new PlaneGeometry(1, 1);
  const contactProps = propDefs.filter((prop) => prop.kind !== 'archive');
  const contacts = new InstancedMesh(contactGeo, contactMat, contactProps.length);
  for (const [index, def] of contactProps.entries()) {
    const radius = def.kind === 'exit' ? 1.35 : 0.97;
    dummy.position.set(def.x, 0.009, def.z);
    dummy.rotation.set(-Math.PI / 2, 0, 0);
    dummy.scale.set(radius, radius * 0.75, 1);
    dummy.updateMatrix();
    contacts.setMatrixAt(index, dummy.matrix);
  }
  const entityContact = new Mesh(contactGeo, contactMat);
  entityContact.rotation.x = -Math.PI / 2;
  entityContact.scale.set(1.65, 1.2, 1);
  scene.add(contacts, entityContact);

  // 手电筒：挂在相机上，跟随转向
  const torch = new SpotLight(0xfff3d3, TORCH_INTENSITY, 23, Math.PI / 6.2, 0.68, 1.65);
  torch.shadow.bias = -0.00022;
  torch.shadow.normalBias = 0.018;
  torch.shadow.camera.near = 0.21;
  torch.shadow.camera.far = 23;
  torch.shadow.radius = 1.7;
  torch.position.set(0.16, -0.12, 0.1);
  torch.target.position.set(0, 0, -1);
  camera.add(torch);
  camera.add(torch.target);

  const lampDistances = new Float64Array(lamps.length);
  const lampOrder = lamps.map((_, index) => index);
  const activeLamps: Array<Lamp | undefined> = [];
  let lastLightCell = -1;
  function placeLights(state: PlayerState): void {
    const gx = Math.floor(state.x / CELL_SIZE_METERS);
    const gy = Math.floor(state.z / CELL_SIZE_METERS);
    const cell = gy * grid.w + gx;
    if (cell !== lastLightCell) {
      lastLightCell = cell;
      const cellX = (gx + 0.5) * CELL_SIZE_METERS;
      const cellZ = (gy + 0.5) * CELL_SIZE_METERS;
      for (const [index, lamp] of lamps.entries()) {
        lampDistances[index] = (lamp.x - cellX) ** 2 + (lamp.z - cellZ) ** 2;
      }
      lampOrder.sort((a, b) => lampDistances[a]! - lampDistances[b]!);
      activeLamps.length = 0;
      for (const index of lampOrder) {
        const lamp = lamps[index]!;
        if (lampDistances[index]! > 17 ** 2 || activeLamps.length >= quality.lights) break;
        if (countWalls(grid, cellX, cellZ, lamp.x, lamp.z) === 0) activeLamps.push(lamp);
      }
    }
    for (let i = 0; i < quality.lights; i += 1) {
      const lamp = activeLamps[i];
      const light = lights[i]!;
      if (!lamp) {
        light.intensity = 0;
        continue;
      }
      light.position.set(lamp.x, WALL_HEIGHT - 0.22, lamp.z);
      const pulse = Math.sin(elapsed * 7.1 + lamp.x * 0.51) * 0.5 + 0.5;
      light.intensity = (powered ? 70 : 47) * (lamp.flicker && pulse > 0.95 ? 0.46 : 1);
    }
  }

  // ---- 关卡物件 ----
  const propViews = new Map<string, PropView>();
  for (const def of propDefs) {
    const view = createPropView(def.kind);
    view.group.position.set(def.x, 0, def.z);
    if (def.wall) view.group.rotation.y = Math.atan2(-def.wall.dx, -def.wall.dz);
    view.group.traverse((mesh) => { if (mesh instanceof Mesh) mesh.castShadow = mesh.receiveShadow = true; });
    scene.add(view.group);
    propViews.set(def.id, view);
  }

  // ---- 实体：Bacteria（瘦长人形，会追人） ----
  const entityModel = createTendril((ready) => { canvas.dataset.entityModel = ready ? 'tendril' : 'fallback'; });
  const entityGroup = entityModel.group;
  entityGroup.visible = false;
  let previousEntity: { x: number; z: number } | undefined;
  let facing = Number.NaN;
  scene.add(entityGroup);

  let torchOn = true;
  let powered = false;
  let elapsed = 0;
  function resize(w: number, h: number): void {
    if (!(w > 0) || !(h > 0)) return;
    width = w;
    height = h;
    const size = renderSize(w, h, quality.shortEdge, bufferLimit);
    if (canvas.width !== size.width || canvas.height !== size.height) renderer.setSize(size.width, size.height, false);
    if (camera.aspect !== w / h) {
      camera.aspect = w / h;
      camera.fov = camera.aspect > 1.4 ? 60 : 74;
      camera.updateProjectionMatrix();
    }
    post.configure(size.width, size.height, quality.hdr, quality.shortEdge === 540 ? 0.07 : 0.15);
  }

  function applyPreset(): void {
    renderer.shadowMap.enabled = quality.shadowSize > 0;
    torch.castShadow = quality.shadowSize > 0 && torchOn;
    if (quality.shadowSize) torch.shadow.mapSize.setScalar(quality.shadowSize);
    else if (torch.shadow.map) {
      torch.shadow.map.dispose();
      torch.shadow.map = null;
    }
    floors.receiveShadow = walls.receiveShadow = ceilings.receiveShadow = trims.receiveShadow = renderer.shadowMap.enabled;
    walls.castShadow = renderer.shadowMap.enabled;
    if (doorway) doorway.castShadow = doorway.receiveShadow = renderer.shadowMap.enabled;
    for (const [index, light] of lights.entries()) {
      if (index < quality.lights) scene.add(light);
      else scene.remove(light);
    }
    fog.far = quality.fogFar;
    lastLightCell = -1;
    resize(width, height);
  }
  applyPreset();

  return {
    camera,
    setQuality(preset, textures) {
      quality = preset;
      const maps = [[wallMat, textures.wall], [floorMat, textures.carpet], [ceilMat, textures.ceiling]] as const;
      for (const [material, baked] of maps) {
        material.map = baked.albedo;
        material.normalMap = baked.normal;
        material.roughnessMap = baked.roughness;
        material.needsUpdate = true;
      }
      glassMat.map = textures.lamp.albedo;
      glassMat.needsUpdate = true;
      applyPreset();
    },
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
      entityContact.visible = visible;
      if (visible) {
        entityGroup.position.set(entity.x, 0, entity.z);
        entityContact.position.set(entity.x, 0.013, entity.z);
        const goalYaw = -entity.yaw - Math.PI / 2;
        const difference = goalYaw - facing;
        facing = Number.isFinite(facing) && dt > 0
          ? facing + Math.atan2(Math.sin(difference), Math.cos(difference)) * Math.min(1, dt * 11)
          : goalYaw;
        entityGroup.rotation.y = facing;
        const chasing = entity.mode === 'chase' || entity.mode === 'grab';
        const speed = previousEntity && dt > 0
          ? Math.min(7, Math.hypot(entity.x - previousEntity.x, entity.z - previousEntity.z) / dt) : 0;
        entityModel.update(dt, speed, chasing);
      }
      if (!previousEntity) previousEntity = { x: entity.x, z: entity.z };
      else {
        previousEntity.x = entity.x;
        previousEntity.z = entity.z;
      }
      for (const view of propViews.values()) view.update(dt);

      const dx = entity.x - state.x;
      const dz = entity.z - state.z;
      const dist = Math.hypot(dx, dz);
      const stress = Math.max(0, Math.min(1, 1 - dist / STRESS_DISTANCE));

      const exposure = (powered ? 1.1 : 0.98) * (1 - stress * 0.10);
      ambient.intensity = powered ? 0.87 : 0.73;
      glassMat.color.setHex(powered ? 0xfff1cf : 0xc4aa77);
      // 离得越近，手电越抖
      const shake = stress * 0.02;
      torch.position.x = 0.16 + Math.sin(elapsed * 21) * shake;
      torch.position.y = -0.12 + Math.cos(elapsed * 17) * shake;

      post.render(scene, camera, exposure, stress);
    },
    setPropState(id: string, state: PropState) {
      propViews.get(id)?.setState(state);
    },
    setPowered(on: boolean) {
      powered = on;
    },
    toggleTorch() {
      torchOn = !torchOn;
      torch.intensity = torchOn ? TORCH_INTENSITY : 0;
      torch.castShadow = torchOn && quality.shadowSize > 0;
      return torchOn;
    },
    resize,
    dispose() {
      tile.dispose();
      wallTile.dispose();
      doorway?.geometry.dispose();
      backing?.geometry.dispose();
      backing?.material.dispose();
      floors.dispose();
      ceilings.dispose();
      walls.dispose();
      wallTex?.dispose();
      carpetTex?.dispose();
      ceilingTex?.dispose();
      wallMat.dispose();
      floorMat.dispose();
      ceilMat.dispose();
      trimGeo.dispose();
      trimMat.dispose();
      trims.dispose();
      housingGeo.dispose();
      housingMat.dispose();
      housings.dispose();
      glassGeo.dispose();
      glassMat.dispose();
      glasses.dispose();
      contactGeo.dispose();
      contactMat.dispose();
      contacts.dispose();
      shadowTexture.dispose();
      torch.shadow.dispose();
      entityModel.dispose();
      for (const view of propViews.values()) view.dispose();
      propViews.clear();
      post.dispose();
      renderer.dispose();
    },
  };
}
