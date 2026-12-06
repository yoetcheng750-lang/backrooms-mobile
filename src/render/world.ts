import { GAME_CONFIG } from '../config';
import type { DeathCause } from '../logic/operations';
import type { EntityKind } from '../logic/entity';
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  CanvasTexture,
  DoubleSide,
  CylinderGeometry,
  HemisphereLight,
  BoxGeometry,
  Fog,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  SpotLight,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TextureLoader,
  type WebGLRenderer,
} from 'three';
import { CELL_SIZE_METERS, type MazeGrid, type MazeStyle } from '../logic/maze';
import { bobOffset, type PlayerState } from '../logic/player';
import type { BakedLibrary } from './bakeTextures';
import type { PropDef } from '../logic/level';
import { NICHE_DEPTH, NICHE_EYE_HEIGHT, NICHE_HEIGHT, NICHE_WIDTH, type HideSpot } from '../logic/hiding';
import type { AudioLampSource } from '../audio/rig';
import { createTendril } from './tendril';
import { createDoorway, createDoorwayBacking, DOOR_FRAME_WIDTH } from './doorway';
import { createPropView, type PropState, type PropView } from './props';
import { makeCarpetTexture, makeCeilingTexture, makeWallTexture } from './textures';
import { createPostFX } from './post';
import { createRenderDevice } from './device';
import { QUALITY_PRESETS, renderSize, resolveShadows, type QualityPreset, type ShadowQuality, type ImageSharpness } from './quality';
import { countWalls } from '../logic/hearing';
import { createLobbyLighting, lampOutput, lampSeed, type CeilingLamp } from './lobbyLighting';
import { grabPose } from './grab';
import { SMILER_CROP, SMILER_SOURCE } from './smilerArt';

const WALL_HEIGHT = 3.0;
const EYE_HEIGHT = 1.62;
const HIDE_PITCH_LIMIT = 0.36;
const STRESS_DISTANCE = 22;
const TORCH_INTENSITY = GAME_CONFIG.post.torchIntensity;
const THEMES = {
  lobby: { fog: 0x14130d, sky: 0xfff0cf, ground: 0x5c5535, lamp: 0xffedc4, bake: 0xfff4d5, shade: 0x726044, floor: 'carpet' },
  warehouse: { fog: 0x11191a, sky: 0xd3e9ee, ground: 0x3f5052, lamp: 0xd6e7ee, bake: 0xe5f3ff, shade: 0x475453, floor: 'wall',
    surfaces: [[0.77, 0.94, 1.06], [0.65, 0.77, 0.84], [0.82, 0.96, 1.08]] },
  service: { fog: 0x19120d, sky: 0xe2ceaf, ground: 0x534234, lamp: 0xe9b97c, bake: 0xeac798, shade: 0x624630, floor: 'wall',
    surfaces: [[0.77, 0.65, 0.52], [0.63, 0.56, 0.46], [0.66, 0.60, 0.52]] },
} as const;
const EDGES = [
  { dx: 1, dz: 0, rotY: -Math.PI / 2 }, { dx: -1, dz: 0, rotY: Math.PI / 2 },
  { dx: 0, dz: 1, rotY: Math.PI }, { dx: 0, dz: -1, rotY: 0 },
] as const;

export interface EntityView {
  x: number;
  z: number;
  yaw: number;
  mode: string;
  kind?: EntityKind;
}

export interface WorldRender {
  /** 每帧最开头调用一次，用于让帧内缓存失效 */
  beginFrame(): void;
  readonly camera: PerspectiveCamera;
  setQuality(preset: QualityPreset, textures: BakedLibrary): void;
  setShadows(value: ShadowQuality): void;
  setSharpness(value: ImageSharpness): void;
  render(state: PlayerState, yaw: number, pitch: number, entity: EntityView | undefined, dt: number, dying?: number, hideBlend?: number): void;
  getAudioLights(x: number, z: number): AudioLampSource[];
  isNightmareLit(x: number, z: number, observer: PlayerState, yaw: number, pitch: number): boolean;
  setNightmare(presence?: { x: number; z: number; remaining: number }): void;
  /** 手电筒开关 */
  toggleTorch?(): boolean;
  /** 更新某个关卡物件的表现 */
  setPropState(id: string, state: PropState): void;
  setPropVisible(id: string, visible: boolean): void;
  setPropEffect(id: string, effect: number): void;
  setPropCells(id: string, cells: number): void;
  setCircuits(circuits: ReadonlyMap<string, number>): void;
  setEmergency(value: boolean, heat: number): void;
  setSecondary(entity?: EntityView): void;
  setSubject(cause?: DeathCause): void;
  setMotionBlur(value: number): void;
  /** True only when the requested prop has a visible, non-empty scene view. */
  hasProp(id: string): boolean;
  /** 供电恢复：全部灯管拉满 */
  setPowered(on: boolean): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

interface Lamp extends CeilingLamp {
  lengthwise: boolean;
}

function isFloor(grid: MazeGrid, gx: number, gy: number): boolean {
  if (gx < 0 || gy < 0 || gx >= grid.w || gy >= grid.h) return false;
  return grid.cells[gy * grid.w + gx] === 1;
}

function createServicePipes(grid: MazeGrid) {
  const segments: Array<{ x: number; z: number; alongX: boolean }> = [];
  for (let y = 1; y < grid.h - 1; y += 1) {
    for (let x = 1; x < grid.w - 1; x += 1) {
      if (!isFloor(grid, x, y)) continue;
      const alongX = y % 5 === 2 && (isFloor(grid, x - 1, y) || isFloor(grid, x + 1, y));
      const alongZ = x % 7 === 4 && (isFloor(grid, x, y - 1) || isFloor(grid, x, y + 1));
      if (alongX) segments.push({ x: (x + 0.5) * CELL_SIZE_METERS, z: y * CELL_SIZE_METERS + 0.54, alongX: true });
      if (alongZ) segments.push({ x: x * CELL_SIZE_METERS + 0.54, z: (y + 0.5) * CELL_SIZE_METERS, alongX: false });
    }
  }
  const geometry = new CylinderGeometry(0.073, 0.073, CELL_SIZE_METERS, 7);
  const material = new MeshStandardMaterial({ color: 0x563422, roughness: 0.67, metalness: 0.28 });
  const mesh = new InstancedMesh(geometry, material, segments.length);
  const pose = new Object3D();
  for (const [index, { x, z, alongX }] of segments.entries()) {
    pose.position.set(x, alongX ? 2.76 : 2.91, z);
    pose.rotation.set(alongX ? 0 : Math.PI / 2, 0, alongX ? Math.PI / 2 : 0);
    pose.updateMatrix();
    mesh.setMatrixAt(index, pose.matrix);
  }
  return mesh;
}

export interface WorldInit {
  canvas: HTMLCanvasElement;
  grid: MazeGrid;
  quality?: QualityPreset;
  shadows?: ShadowQuality;
  style?: MazeStyle;
  /** 外部已创建好的 renderer（烘焙阶段复用，避免重复创建 WebGL 上下文） */
  renderer?: WebGLRenderer;
  context?: WebGL2RenderingContext;
  /** 烘焙好的程序化材质 */
  library?: BakedLibrary;
  /** 关卡物件 */
  props?: readonly PropDef[];
  /** 真实可进入的墙体凹室 */
  hideSpots?: readonly HideSpot[];
}

export function createWorld(init: WorldInit): WorldRender {
  const { canvas, grid, library } = init;
  const style = init.style ?? 'lobby';
  const theme = THEMES[style];
  let quality = init.quality ?? QUALITY_PRESETS.medium;
  let shadowQuality = init.shadows ?? 'auto';
  let shadows = resolveShadows(shadowQuality, quality);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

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
  renderer.setClearColor(theme.fog, 1);
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  const bufferLimit = Math.min(renderer.capabilities.maxTextureSize, context.getParameter(context.MAX_RENDERBUFFER_SIZE));
  const shadowTextureLimit = Math.min(renderer.capabilities.maxTextureSize, context.getParameter(context.MAX_TEXTURE_SIZE));


  let width = canvas.clientWidth || Math.max(1, window.innerWidth);
  let height = canvas.clientHeight || Math.max(1, window.innerHeight);

  const scene = new Scene();
  const fog = new Fog(theme.fog, 12, quality.fogFar);
  scene.fog = fog;

  const camera = new PerspectiveCamera(74, width / Math.max(1, height), 0.08, quality.fogFar + 8);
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
    map: library?.[theme.floor].albedo ?? carpetTex,
    normalMap: library?.[theme.floor].normal,
    roughnessMap: library?.[theme.floor].roughness,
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

  wallMat.normalScale.setScalar(0.52);
  floorMat.normalScale.setScalar(0.62);
  ceilMat.normalScale.setScalar(0.42);

  const propDefs = init.props ?? [];
  const hideSpots = init.hideSpots ?? [];
  const hideSpotByKey = new Map(hideSpots.map((spot) => [`${spot.wall.gx},${spot.wall.gy},${spot.wall.dx},${spot.wall.dz}`, spot]));
  const hideNiches: Group[] = [];
  const nicheWallGeo = createDoorway(WALL_HEIGHT, NICHE_WIDTH, NICHE_HEIGHT);
  const nicheGeometry = new BoxGeometry(1, 1, 1);
  const nicheFrameMat = new MeshStandardMaterial({ color: 0x8a8062, roughness: 0.94, metalness: 0.02, side: DoubleSide });
  const nicheLiningMat = new MeshStandardMaterial({ color: 0x454235, roughness: 1, metalness: 0, side: DoubleSide });
  const nicheBackMat = new MeshStandardMaterial({ color: 0x24231d, emissive: 0x080806, emissiveIntensity: 0.22, roughness: 1, metalness: 0, side: DoubleSide });
  const exit = propDefs.find((prop) => prop.kind === 'exit' && prop.wall);
  const opening = exit?.dynamic ? undefined : exit?.wall;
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
        const x = (gx + 0.5) * CELL_SIZE_METERS;
        const z = (gy + 0.5) * CELL_SIZE_METERS;
        const seed = lampSeed({ x, z });
        lamps.push({
          x,
          z,
          // About 28% of tubes have a distinct, repeatable fault pattern.
          flicker: seed % 100 < 28,
          lengthwise: !rowCorridor && columnCorridor,
        });
      }
    }
  }

  const lobbyLighting = createLobbyLighting(grid, lamps, theme.bake);
  const surfaces = 'surfaces' in theme ? theme.surfaces : undefined;
  lobbyLighting.install(wallMat, 'wall', surfaces?.[0]);
  lobbyLighting.install(floorMat, 'floor', surfaces?.[1]);
  lobbyLighting.install(ceilMat, 'ceiling', surfaces?.[2]);

  const tile = new PlaneGeometry(CELL_SIZE_METERS, CELL_SIZE_METERS);
  const floors = new InstancedMesh(tile, floorMat, floorCount);
  const ceilings = new InstancedMesh(tile, ceilMat, floorCount);
  const wallTile = new PlaneGeometry(CELL_SIZE_METERS, WALL_HEIGHT);
  const walls = new InstancedMesh(wallTile, wallMat, wallCount - Number(!!opening) - hideSpots.length);
  const nicheSurrounds = new InstancedMesh(nicheWallGeo, wallMat, hideSpots.length);
  wallMat.shadowSide = DoubleSide;
  const trimGeo = new BoxGeometry(CELL_SIZE_METERS, 0.11, 0.036);
  const trimMat = new MeshStandardMaterial({ color: theme.shade, roughness: 0.82 });
  const trims = new InstancedMesh(trimGeo, trimMat, wallCount + Number(!!opening) - hideSpots.length);

  const dummy = new Object3D();
  const tint = wallMat.color.clone();
  const wallTint = wallMat.color.clone().setHex(0xe8d99f);
  const floorTint = wallMat.color.clone().setHex(0xd0bd8b);
  const ceilingTint = wallMat.color.clone().setHex(0xb9b29f);

  let fi = 0;
  let wi = 0;
  let ti = 0;
  let ni = 0;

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
      const shade = 1 - ((gx * 17 + gy * 37) % 7) * 0.003;
      floors.setColorAt(fi, tint.copy(floorTint).multiplyScalar(shade));

      dummy.position.set(cx, WALL_HEIGHT, cz);
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.updateMatrix();
      ceilings.setMatrixAt(fi, dummy.matrix);
      ceilings.setColorAt(fi, ceilingTint);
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
        const hideSpot = hideSpotByKey.get(`${gx},${gy},${edge.dx},${edge.dz}`);
        if (hideSpot) {
          const niche = new Group();
          const addPart = (x: number, y: number, z: number, sx: number, sy: number, sz: number, material: MeshStandardMaterial) => {
            const part = new Mesh(nicheGeometry, material);
            part.position.set(x, y, z);
            part.scale.set(sx, sy, sz);
            part.castShadow = true;
            part.receiveShadow = true;
            niche.add(part);
          };
          const halfWidth = NICHE_WIDTH / 2;
          const length = NICHE_DEPTH + 0.1;
          for (const side of [-1, 1]) {
            addPart(side * (halfWidth + 0.05), NICHE_HEIGHT / 2, -NICHE_DEPTH / 2,
              0.1, NICHE_HEIGHT + 0.12, length, nicheLiningMat);
            addPart(side * (halfWidth + 0.055), NICHE_HEIGHT / 2, 0.026,
              0.11, NICHE_HEIGHT + 0.12, 0.12, nicheFrameMat);
          }
          addPart(0, NICHE_HEIGHT + 0.05, 0.026, NICHE_WIDTH, 0.10, 0.12, nicheFrameMat);
          addPart(0, NICHE_HEIGHT + 0.05, -NICHE_DEPTH / 2, NICHE_WIDTH + 0.2, 0.10, length, nicheLiningMat);
          addPart(0, -0.038, -NICHE_DEPTH / 2, NICHE_WIDTH + 0.2, 0.10, length, nicheLiningMat);
          addPart(0, NICHE_HEIGHT / 2, -NICHE_DEPTH - 0.02, NICHE_WIDTH + 0.2, NICHE_HEIGHT + 0.20, 0.12, nicheBackMat);
          niche.position.set(cx + edge.dx * CELL_SIZE_METERS / 2, 0, cz + edge.dz * CELL_SIZE_METERS / 2);
          niche.rotation.y = edge.rotY;
          niche.updateMatrix();
          nicheSurrounds.setMatrixAt(ni, niche.matrix);
          nicheSurrounds.setColorAt(ni++, wallTint);
          scene.add(niche);
          hideNiches.push(niche);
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
        const shade = 1 - ((gx * 23 + gy * 41 + wi) % 11) * 0.003;
        walls.setColorAt(wi, tint.copy(wallTint).multiplyScalar(shade));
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

  scene.add(floors, ceilings, walls, trims, nicheSurrounds);

  const pipes = style === 'service' ? createServicePipes(grid) : undefined;
  if (pipes) scene.add(pipes);

  const housingGeo = new BoxGeometry(1.65, 0.11, 0.65);
  const glassGeo = new PlaneGeometry(1.48, 0.49);
  const tubeGeo = new BoxGeometry(1.26, 0.038, 0.052);
  const housingMat = new MeshStandardMaterial({
    color: 0x77715f, roughness: 0.76, metalness: 0.12,
    emissive: 0x211708, emissiveIntensity: 0.28,
  });
  const glassMat = new MeshBasicMaterial({ color: 0xffd58b, map: library?.lamp.albedo, toneMapped: false });
  const tubeMat = new MeshBasicMaterial({ color: 0xffc66f, toneMapped: false });
  const housings = new InstancedMesh(housingGeo, housingMat, lamps.length);
  const glasses = new InstancedMesh(glassGeo, glassMat, lamps.length);
  const tubes = new InstancedMesh(tubeGeo, tubeMat, lamps.length * 2);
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
    for (let tube = 0; tube < 2; tube += 1) {
      dummy.position.set(lamp.x, WALL_HEIGHT - 0.16, lamp.z);
      dummy.rotation.set(0, rotation, 0);
      dummy.position.x += rotation === 0 ? 0 : (tube === 0 ? -0.12 : 0.12);
      dummy.position.z += rotation === 0 ? (tube === 0 ? -0.12 : 0.12) : 0;
      dummy.updateMatrix();
      tubes.setMatrixAt(index * 2 + tube, dummy.matrix);
    }
  });
  scene.add(housings, glasses, tubes);

  // Keep ambient fill low so the flashlight and each fluorescent pool define the scene.
  const ambient = new HemisphereLight(theme.sky, theme.ground, 0.12);
  scene.add(ambient);

  const lights = Array.from({ length: QUALITY_PRESETS.high.lights }, () =>
    new PointLight(theme.lamp, 0, 12, 2));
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
  const torch = new SpotLight(0xfff0d0, TORCH_INTENSITY, GAME_CONFIG.post.torchDistance, GAME_CONFIG.post.torchAngle, 0.72, 1.65);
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
  const faultyLamps = lamps.flatMap((lamp, index) => lamp.flicker ? [index] : []);
  let circuits: ReadonlyMap<string, number> = new Map();
  const circuitControls = propDefs.filter(p => p.feature === 'light');
  const lampCircuit = new Map(lamps.flatMap(lamp => {
    const nearest = circuitControls.reduce<PropDef | undefined>((best, current) => !best ||
      (lamp.x-current.x)**2+(lamp.z-current.z)**2 < (lamp.x-best.x)**2+(lamp.z-best.z)**2 ? current : best, undefined);
    return nearest ? [[lamp, nearest.id] as const] : [];
  }));
  function outputFor(lamp: Lamp): number {
    const id = lampCircuit.get(lamp);
    return lampOutput(lamp, elapsed) * (id && (circuits.get(id) ?? 0) <= 0 ? .32 : 1);
  }
  const lampColor = glassMat.color.clone();
  const lastLampOutputs = new Float32Array(lamps.length).fill(1);
  // instanceColor 只在 setColorAt 时才被分配。之前整段放在 faultyLamps.length > 0 里，
  // 一旦某张图恰好没有故障灯，glasses.instanceColor 就一直是 null，
  // 下面按电路调光的 if (glasses.instanceColor) 整块被跳过 —— 表现是拉闸后灯不灭。
  // 这里无条件初始化一次（只在建场景时跑，不进帧循环）。
  lampColor.setScalar(1);
  for (let index = 0; index < lamps.length; index += 1) {
    glasses.setColorAt(index, lampColor);
    tubes.setColorAt(index * 2, lampColor);
    tubes.setColorAt(index * 2 + 1, lampColor);
  }
  let lastLightCell = -1;
  // isNightmareLit 的帧内缓存：stamp 记录写入世代，整帧只递增一次世代号即可整体失效
  const litStamp = new Uint32Array(grid.w * grid.h);
  const litResult = new Uint8Array(grid.w * grid.h);
  let litGeneration = 1;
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
      const output = outputFor(lamp);
      light.intensity = (powered ? 14 : 7.5) * output;
      light.color.setHex(emergency ? 0xff593b : theme.lamp);
      if (emergency) light.intensity *= .6 + .22 * Math.sin(elapsed * 4);
    }
  }

  // ---- 关卡物件 ----
  const propViews = new Map<string, PropView>();
  for (const def of propDefs) {
    const view = createPropView(def.kind, def.feature, def.dynamic);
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
  let extra: EntityView | undefined;
  let subject: DeathCause | undefined;
  let motionBlur = 0.35;
  let emergency = false;
  let heat = 0;
  let previousYaw: number | undefined;
  const secondaryGeometry = new BoxGeometry(.28,.75,.22);
  const secondaryMaterial = new MeshStandardMaterial({ color: 0x403b3a, roughness: .9 });
  const houndMaterial = secondaryMaterial.clone();
  houndMaterial.color.setHex(0x4a3229);
  const actorGroups = [secondaryMaterial, houndMaterial].map(material => {
    const group = new Group();
    const pieces = Array.from({ length: 6 }, () => {
      const piece = new Mesh(secondaryGeometry, material);
      group.add(piece);
      return piece;
    });
    scene.add(group);
    return { group, pieces };
  });
  function placeSecondary(target: EntityView | undefined, movement: number, slot: number): void {
    const { group: secondary, pieces } = actorGroups[slot]!;
    secondary.visible = !!target;
    if (!target) return;
    const hound = target.kind === 'hound';
    secondary.position.set(target.x, 0, target.z);
    secondary.rotation.y = -target.yaw - Math.PI/2;
    pieces[0]!.scale.set(hound ? 1.6 : 1.55, .8, hound ? 4.6 : 1.1);
    pieces[0]!.position.set(0,hound ? .62 : 1.35,0);
    pieces[1]!.scale.set(hound ? 1.1 : .83,.37,hound ? 1.8 : 1);
    pieces[1]!.position.set(0,hound ? .69 : 1.84,hound ? .62 : 0);
    for (let index=0; index<4; index+=1) {
      const side=index%2 ? -1 : 1;
      const fore=index<2;
      const piece=pieces[index+2]!;
      piece.scale.set(.58,hound ? .66 : (fore ? .95 : 1.05),.75);
      piece.position.set(side*(hound ? .19 : (fore ? .32 : .14)),hound ? .3 : (fore ? 1.24 : .48),hound ? (fore ? .35 : -.34) : 0);
      piece.rotation.x=Math.sin(elapsed*(target.mode==='chase'?15:6)+index*2.9)*movement;
    }
  }

  const nightmareTexture = new TextureLoader().load(SMILER_SOURCE, (texture) => {
    const { x, y, width, height } = SMILER_CROP;
    texture.offset.set(x / texture.image.width, 1 - (y + height) / texture.image.height);
    texture.repeat.set(width / texture.image.width, height / texture.image.height);
  }, undefined, () => {});
  nightmareTexture.colorSpace = SRGBColorSpace;
  const nightmareMaterial = new SpriteMaterial({
    map: nightmareTexture, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, fog: false,
  });
  const nightmareSprite = new Sprite(nightmareMaterial);
  nightmareSprite.scale.set(1.65, 1.65 * SMILER_CROP.height / SMILER_CROP.width, 1);
  nightmareSprite.visible = false;
  scene.add(nightmareSprite);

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

  function applyShadows(): void {
    const previousSize = torch.shadow.mapSize.x;
    const requested = resolveShadows(shadowQuality, quality);
    const supportedMap = requested.map > 0 && shadowTextureLimit >= 512
      ? Math.min(requested.map, shadowTextureLimit)
      : 0;
    shadows = { ...requested, map: supportedMap };
    renderer.shadowMap.enabled = shadows.map > 0;
    torch.castShadow = shadows.map > 0 && torchOn;
    if (shadows.map !== previousSize && torch.shadow.map) {
      torch.shadow.map.dispose();
      torch.shadow.map = null;
    }
    if (shadows.map) torch.shadow.mapSize.setScalar(shadows.map);
    lobbyLighting.strength.value = shadows.corners;
    contactMat.opacity = shadows.contact;
    canvas.dataset.shadowMap = String(shadows.map);
    floors.receiveShadow = walls.receiveShadow = ceilings.receiveShadow = trims.receiveShadow = renderer.shadowMap.enabled;
    // 墙体是一个覆盖整张地图的 InstancedMesh，包围球包住全关 → 视锥剔除完全失效。
    // 让它投阴影等于每次阴影 pass 都把全关墙体顶点提交一遍，
    // 而手电阴影本身只有 23 米远。墙面的明暗已由烘焙 AO + 接触阴影负责，
    // 所以墙体只接收阴影、不投射；投射交给 props 与实体。
    walls.castShadow = false;
    nicheSurrounds.castShadow = false;
    nicheSurrounds.receiveShadow = renderer.shadowMap.enabled;
    if (doorway) doorway.castShadow = doorway.receiveShadow = renderer.shadowMap.enabled;
  }

  function applyPreset(): void {
    applyShadows();
    for (const [index, light] of lights.entries()) {
      if (index < quality.lights) scene.add(light);
      else scene.remove(light);
    }
    fog.far = quality.fogFar;
    camera.far = quality.fogFar + 8;
    camera.updateProjectionMatrix();
    lastLightCell = -1;
    resize(width, height);
  }
  applyPreset();

  function getAudioLights(x: number, z: number): AudioLampSource[] {
    // 每帧调用，lamps 在 Level 0 有上千盏：先用平方距离筛掉 30 米外的，
    // 只对通过筛选的少数灯开方，避免每帧上千次 Math.hypot。
    const nearest: Array<{ lamp: Lamp; distanceSq: number }> = [];
    const maxSq = 30 * 30;
    for (const lamp of lamps) {
      const dx = lamp.x - x;
      const dz = lamp.z - z;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq > maxSq) continue;
      let index = nearest.findIndex((entry) => distanceSq < entry.distanceSq);
      if (index < 0) index = nearest.length;
      if (index >= 3) continue;
      nearest.splice(index, 0, { lamp, distanceSq });
      if (nearest.length > 3) nearest.pop();
    }
    return nearest.map(({ lamp, distanceSq }) => ({
      x: lamp.x,
      y: WALL_HEIGHT - 0.22,
      z: lamp.z,
      distance: Math.sqrt(distanceSq),
      walls: countWalls(grid, x, z, lamp.x, lamp.z),
      output: outputFor(lamp),
    }));
  }

  return {
    /** 每帧最开头调用一次：推进明暗判定缓存的世代号，让上一帧结果整体失效。
     *  必须在任何 isNightmareLit 调用之前执行 —— 之前放在 render() 里，
     *  而调用方在 render() 之前就查询了，导致缓存一直在用上一帧的结论。 */
    beginFrame() {
      litGeneration = litGeneration >= 0xffffffff ? 1 : litGeneration + 1;
    },
    camera,
    getAudioLights,
    isNightmareLit(x, z, observer, yaw, pitch) {
      // 梦魇每 2 秒会在 11x11 格里逐个试位置（最多 121 次），
      // 而每次都要扫上千盏灯 + 若干次 countWalls，峰值二十多万次运算。
      // 按格子做帧内缓存：同一帧内同一个格子只算一次。
      // 上帝模式能飞出地图范围，这时格子坐标可能为负或超出 grid：
      // 越界下标在 TypedArray 上读回 undefined、写入被静默丢弃，
      // 不会崩但缓存永远命中不了。越界时干脆绕过缓存。
      const cellX = Math.floor(x / CELL_SIZE_METERS);
      const cellY = Math.floor(z / CELL_SIZE_METERS);
      const cached = cellX >= 0 && cellX < grid.w && cellY >= 0 && cellY < grid.h;
      const cacheKey = cached ? cellY * grid.w + cellX : -1;
      if (cached && litStamp[cacheKey] === litGeneration) return litResult[cacheKey] === 1;
      const radius = powered ? 6.5 : 5;
      if (lamps.some((lamp) => (lamp.x - x) ** 2 + (lamp.z - z) ** 2 < radius ** 2 * outputFor(lamp) &&
        countWalls(grid, x, z, lamp.x, lamp.z) === 0)) {
        if (cached) {
          litStamp[cacheKey] = litGeneration;
          litResult[cacheKey] = 1;
        }
        return true;
      }
      let lit = false;
      if (torchOn) {
        const dx = x - observer.x;
        const dz = z - observer.z;
        const distance = Math.hypot(dx, dz);
        lit = distance < torch.distance &&
          (Math.cos(yaw) * dx + Math.sin(yaw) * dz) * Math.cos(pitch) >= distance * Math.cos(torch.angle) &&
          countWalls(grid, observer.x, observer.z, x, z) === 0;
      }
      if (cached) {
        litStamp[cacheKey] = litGeneration;
        litResult[cacheKey] = lit ? 1 : 0;
      }
      return lit;
    },
    setNightmare(presence) {
      nightmareSprite.visible = !!presence && !!nightmareTexture.image;
      canvas.dataset.nightmare = nightmareSprite.visible ? 'active' : 'idle';
      if (!presence) return;
      nightmareSprite.position.set(presence.x, 1.66, presence.z);
      nightmareMaterial.opacity = Math.min(0.92, presence.remaining * 2.5);
    },
    setQuality(preset, textures) {
      quality = preset;
      const maps = [[wallMat, textures.wall], [floorMat, textures[theme.floor]], [ceilMat, textures.ceiling]] as const;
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
    setShadows(value) {
      shadowQuality = value;
      applyShadows();
    },
    setSharpness(value) {
      post.setSharpness(value === 'sharp' ? 0.14 : value === 'standard' ? 0.035 : -0.065);
    },
    render(state: PlayerState, yaw: number, pitch: number, entity: EntityView | undefined, dt: number, dying = 0, hideBlend = 0) {
      elapsed += dt;
      const motion = grabPose(dying, reducedMotion.matches);
      const baseFov = camera.aspect > 1.4 ? 60 : 74;

      if (dying > 0 && entity) {
        const dx = entity.x - state.x;
        const dz = entity.z - state.z;
        const distance = Math.hypot(dx, dz);
        const faceYaw = distance > 0.001 ? Math.atan2(dz, dx) : yaw;
        const turn = Math.atan2(Math.sin(faceYaw - yaw), Math.cos(faceYaw - yaw)) * motion.turn;
        const drag = motion.pull * Math.max(0, distance - 1.16) / Math.max(distance, 0.01);
        const shake = (Math.sin(dying * (subject === 'hound' ? 47 : 29)) + Math.sin(dying * 42) * 0.32) * motion.shake;
        camera.position.set(state.x + dx * drag, EYE_HEIGHT + bobOffset(state) - motion.pull * 0.15, state.z + dz * drag);
        camera.rotation.set(pitch * (1 - motion.turn) + motion.turn * 0.38 + shake * 0.085,
          -(yaw + turn) - Math.PI / 2 + shake * 0.054, Math.sin(dying * 23) * motion.shake * 0.14);
        camera.fov = baseFov + motion.shake * 9;
        camera.updateProjectionMatrix();
      } else if (dying > 0) {
        const progress = Math.min(1, dying / 1.6);
        const direction = subject === 'steam' ? -1 : 1;
        const sway = Math.sin(dying * (subject === 'anomaly' ? 40 : 19)) * .09 * (1-progress);
        camera.position.set(state.x, EYE_HEIGHT - progress * .82, state.z);
        camera.rotation.set(pitch + direction * progress * .57, -yaw - Math.PI/2 + sway, progress * .20);
      } else {
        const hidden = Math.max(0, Math.min(1, hideBlend));
        const eyeHeight = EYE_HEIGHT + bobOffset(state) * (1 - hidden) + (NICHE_EYE_HEIGHT - EYE_HEIGHT) * hidden;
        // 上帝模式飞行：flyY 直接叠到眼高上，可以升到天花板之外或沉到地板以下
        camera.position.set(state.x, eyeHeight + (state.flyY ?? 0), state.z);
        const hidePitch = Math.max(-HIDE_PITCH_LIMIT, Math.min(HIDE_PITCH_LIMIT, pitch));
        const viewPitch = pitch * (1 - hidden) + hidePitch * hidden;
        camera.rotation.set(viewPitch, -yaw - Math.PI / 2, 0);
        const targetFov = baseFov + hidden * (58 - baseFov);
        if (Math.abs(camera.fov - targetFov) > 0.01) {
          camera.fov = targetFov;
          camera.updateProjectionMatrix();
        }
      }

      placeLights(state);

      // 除了明确休眠，实体始终参与渲染（之前会莫名消失）
      const visible = !!entity && entity.mode !== 'dormant' && entity.kind !== 'hound' && entity.kind !== 'skinstealer';
      // 每帧执行：原先 [a, b].filter(...) 加两次 find 会产生 3 个临时数组和 3 个闭包。
      // 处决期间只看 entity，平时看 entity 和 extra；按 kind 取第一个匹配项，行为等价且零分配。
      const poolB = dying > 0 ? undefined : extra;
      const skinstealer = entity?.kind === 'skinstealer' ? entity
        : poolB?.kind === 'skinstealer' ? poolB : undefined;
      const hound = entity?.kind === 'hound' ? entity
        : poolB?.kind === 'hound' ? poolB : undefined;
      placeSecondary(skinstealer, dying ? .6 : .45, 0);
      placeSecondary(hound, dying ? .6 : .45, 1);
      entityGroup.visible = visible;
      entityContact.visible = visible;
      if (visible && entity) {
        entityGroup.position.set(entity.x, 0, entity.z);
        entityContact.position.set(entity.x, 0.013, entity.z);
        const targetYaw = dying > 0 ? Math.atan2(state.z - entity.z, state.x - entity.x) : entity.yaw;
        const goalYaw = -targetYaw - Math.PI / 2;
        const difference = goalYaw - facing;
        facing = Number.isFinite(facing) && dt > 0
          ? facing + Math.atan2(Math.sin(difference), Math.cos(difference)) * Math.min(1, dt * 11)
          : goalYaw;
        entityGroup.rotation.y = facing;
        const chasing = entity.mode === 'chase' || entity.mode === 'grab';
        const speed = previousEntity && dt > 0
          ? Math.min(7, Math.hypot(entity.x - previousEntity.x, entity.z - previousEntity.z) / dt) : 0;
        entityModel.update(dt, speed, chasing, motion.reach);
      }
      if (!entity) previousEntity = undefined;
      else if (!previousEntity) previousEntity = { x: entity.x, z: entity.z };
      else {
        previousEntity.x = entity.x;
        previousEntity.z = entity.z;
      }
      for (const view of propViews.values()) view.update(dt);

      const dist = entity ? Math.hypot(entity.x - state.x, entity.z - state.z) : Infinity;
      const stress = Math.max(0, Math.min(1, 1 - dist / STRESS_DISTANCE));

      const exposure = (powered ? GAME_CONFIG.post.exposurePowered : GAME_CONFIG.post.exposureUnpowered) * (1 - stress * GAME_CONFIG.post.stressExposureLoss);
      ambient.intensity = powered ? GAME_CONFIG.post.ambientPowered : GAME_CONFIG.post.ambientUnpowered;
      glassMat.color.setHex(powered ? theme.bake : theme.lamp);
      if (glasses.instanceColor) {
        let lampColorsChanged = false;
        for (const index of circuitControls.length ? lamps.keys() : faultyLamps) {
          const output = outputFor(lamps[index]!);
          if (Math.abs(output - lastLampOutputs[index]!) < 0.01) continue;
          lastLampOutputs[index] = output;
          lampColor.setScalar(output);
          glasses.setColorAt(index, lampColor);
          tubes.setColorAt(index * 2, lampColor);
          tubes.setColorAt(index * 2 + 1, lampColor);
          lampColorsChanged = true;
        }
        if (lampColorsChanged) {
          glasses.instanceColor.needsUpdate = true;
          if (tubes.instanceColor) tubes.instanceColor.needsUpdate = true;
        }
      }
      // 离得越近，手电越抖
      const shake = stress * 0.02;
      torch.position.x = 0.16 + Math.sin(elapsed * 21) * shake;
      torch.position.y = -0.12 + Math.cos(elapsed * 17) * shake;

      const rotation = previousYaw === undefined ? 0 : Math.abs(Math.sin(yaw - previousYaw)) / Math.max(dt, .02);
      previousYaw = yaw;
      post.setHeat(heat);
      post.setAnalog(elapsed, style === 'lobby' ? GAME_CONFIG.post.analogLobby : GAME_CONFIG.post.analogOther,
        reducedMotion.matches ? 0 : motionBlur * Math.min(1, state.actualSpeed / 9 + rotation * .19 + (dying > 0 ? .8 : 0)),
        dying > 0 && !entity ? Math.min(.83, dying * .5) : 0);
      post.render(scene, camera, exposure, stress, hideBlend);
    },
    setPropState(id: string, state: PropState) {
      propViews.get(id)?.setState(state);
    },
    setPropVisible(id, visible) {
      const view = propViews.get(id);
      if (view) view.group.visible = visible;
    },
    setPropEffect(id, value) { propViews.get(id)?.setEffect(value); },
    setPropCells(id, value) { propViews.get(id)?.setCells(value); },
    setCircuits(next) { circuits = next; },
    setEmergency(value, effect) { emergency = value; heat = effect; },
    setSecondary(entity) { extra = entity; },
    setSubject(cause) { subject = cause; },
    setMotionBlur(value) { motionBlur = value; },
    hasProp(id: string) {
      const view = propViews.get(id);
      return !!view && view.group.parent === scene && view.group.visible && view.group.children.length > 0;
    },
    setPowered(on: boolean) {
      powered = on;
      lobbyLighting.power.value = on ? 0.86 : 0.68;
    },
    toggleTorch() {
      torchOn = !torchOn;
      torch.intensity = torchOn ? TORCH_INTENSITY : 0;
      torch.castShadow = torchOn && shadows.map > 0;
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
      nicheGeometry.dispose();
      nicheWallGeo.dispose();
      nicheSurrounds.dispose();
      nicheFrameMat.dispose();
      nicheLiningMat.dispose();
      nicheBackMat.dispose();
      for (const niche of hideNiches) { scene.remove(niche); }
      pipes?.geometry.dispose();
      pipes?.material.dispose();
      pipes?.dispose();
      housingGeo.dispose();
      housingMat.dispose();
      housings.dispose();
      glassGeo.dispose();
      glassMat.dispose();
      glasses.dispose();
      tubeGeo.dispose();
      tubeMat.dispose();
      tubes.dispose();
      contactGeo.dispose();
      contactMat.dispose();
      contacts.dispose();
      shadowTexture.dispose();
      lobbyLighting.dispose();
      torch.shadow.dispose();
      entityModel.dispose();
      secondaryGeometry.dispose();
      secondaryMaterial.dispose();
      houndMaterial.dispose();
      nightmareTexture.dispose();
      nightmareMaterial.dispose();
      delete canvas.dataset.nightmare;
      for (const view of propViews.values()) view.dispose();
      propViews.clear();
      post.dispose();
      renderer.dispose();
    },
  };
}
