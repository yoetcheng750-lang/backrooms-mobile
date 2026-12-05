import {
  AmbientLight,
  Fog,
  InstancedMesh,
  MeshLambertMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  WebGLRenderer,
} from 'three';
import { CELL_SIZE_METERS, type MazeGrid } from '../logic/maze';
import { bobOffset, type PlayerState } from '../logic/player';
import { makeCarpetTexture, makeCeilingTexture, makeWallTexture } from './textures';

const WALL_HEIGHT = 3.0;
const EYE_HEIGHT = 1.62;
const LAMP_SPACING = 5;
const ACTIVE_LIGHTS = 4;

export interface WorldRender {
  readonly camera: PerspectiveCamera;
  render(state: PlayerState, yaw: number, time: number, dt: number): void;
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

export function createWorld(canvas: HTMLCanvasElement, grid: MazeGrid): WorldRender {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x0a0805, 1);

  const scene = new Scene();
  scene.fog = new Fog(0x120e07, 5, 38);

  const camera = new PerspectiveCamera(74, 1, 0.08, 64);
  camera.rotation.order = 'YXZ';

  const world = new Object3D();

  // ---- 贴图与材质 ----
  const wallTex = makeWallTexture();
  const carpetTex = makeCarpetTexture();
  const ceilingTex = makeCeilingTexture();
  carpetTex.repeat.set(1, 1);

  const wallMat = new MeshLambertMaterial({ map: wallTex });
  const floorMat = new MeshLambertMaterial({ map: carpetTex });
  const ceilMat = new MeshLambertMaterial({ map: ceilingTex });

  // ---- 统计实例数量 ----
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
  const walls = new InstancedMesh(new PlaneGeometry(CELL_SIZE_METERS, WALL_HEIGHT), wallMat, wallCount);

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

  world.add(floors, ceilings, walls);
  scene.add(world);

  // ---- 灯光 ----
  const ambient = new AmbientLight(0x3a2f18, 1.15);
  scene.add(ambient);

  const lights: PointLight[] = [];
  for (let i = 0; i < ACTIVE_LIGHTS; i += 1) {
    const light = new PointLight(0xfff0c0, 0, 16, 2);
    light.position.set(0, WALL_HEIGHT - 0.15, 0);
    scene.add(light);
    lights.push(light);
  }

  let elapsed = 0;

  function placeLights(state: PlayerState): void {
    // 按距离挑最近的几盏灯，避免一次点亮全场
    const sorted = lamps
      .map((lamp) => ({ lamp, d: (lamp.x - state.x) ** 2 + (lamp.z - state.z) ** 2 }))
      .sort((a, b) => a.d - b.d)
      .slice(0, ACTIVE_LIGHTS);

    for (let i = 0; i < lights.length; i += 1) {
      const light = lights[i]!;
      const entry = sorted[i];
      if (!entry) {
        light.intensity = 0;
        continue;
      }
      light.position.set(entry.lamp.x, WALL_HEIGHT - 0.2, entry.lamp.z);
      let intensity = 9;
      if (entry.lamp.flicker) {
        const pulse = Math.sin(elapsed * 11 + entry.lamp.x) * 0.5 + 0.5;
        intensity *= pulse > 0.55 ? 1 : 0.06;
      }
      light.intensity = intensity;
    }
  }

  return {
    camera,
    render(state: PlayerState, yaw: number, time: number, dt: number) {
      elapsed += dt;
      camera.position.set(state.x, EYE_HEIGHT + bobOffset(state), state.z);
      camera.rotation.set(0, -yaw - Math.PI / 2, 0);
      placeLights(state);
      void time;
      renderer.render(scene, camera);
    },
    resize(width: number, height: number) {
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    },
    dispose() {
      tile.dispose();
      floors.dispose();
      ceilings.dispose();
      walls.dispose();
      wallTex.dispose();
      carpetTex.dispose();
      ceilingTex.dispose();
      wallMat.dispose();
      floorMat.dispose();
      ceilMat.dispose();
      renderer.dispose();
    },
  };
}
