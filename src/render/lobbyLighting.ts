import { Color, DataTexture, LinearFilter, MeshStandardMaterial, RGFormat, Vector2, Vector3 } from 'three';
import { CELL_SIZE_METERS, isWalkable, type MazeGrid } from '../logic/maze';
import { countWalls } from '../logic/hearing';

export interface CeilingLamp {
  x: number;
  z: number;
  /** Stable per-lamp pseudo-random seed; generated from its grid coordinates. */
  seed: number;
  /** Precomputed at world creation so the render loop does not hash seeds. */
  period: number;
  phase: number;
  flicker: boolean;
}

/** Stable integer hash: independent lamp sequences without runtime randomness. */
export function lampSeed(gridX: number, gridY: number): number {
  let value = Math.imul(gridX ^ 0x9e3779b9, 0x85ebca6b);
  value = Math.imul(value ^ gridY, 0xc2b2ae35);
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  return value >>> 0;
}

export function lampFlickerSchedule(seed: number): { period: number; phase: number } {
  const stableSeed = seed >>> 0;
  const period = 18 + (stableSeed % 15);
  const phase = ((stableSeed >>> 8) % 10_000) / 10_000 * period;
  return { period, phase };
}

function smooth01(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

/** Faulty tubes dip gently and briefly on independent, repeatable cycles. */
export function lampOutput(lamp: CeilingLamp, elapsed: number): number {
  if (!lamp.flicker) return 1;
  const t = ((elapsed + lamp.phase) % lamp.period + lamp.period) % lamp.period;
  if (t < 0.1) return 1 - 0.22 * smooth01(t / 0.1);
  if (t < 0.32) return 0.78;
  if (t < 0.55) return 0.78 + 0.22 * smooth01((t - 0.32) / 0.23);
  return 1;
}

const SAMPLES_PER_TILE = 6;
// 12 m keeps the candidate-cell span unchanged (the same 9x9 search window),
// while letting the baked pool taper out more gradually.
const RADIUS = 12;

/**
 * Bake broad ceiling-light pools and wall contacts to a compact two-channel texture.
 * This texture intentionally represents steady/average illumination; the active
 * PointLights and their matching instanced tubes share lampOutput() for brief faults.
 */
export function createLobbyLighting(grid: MazeGrid, lamps: readonly CeilingLamp[], light = 0xfff4d5) {
  const width = grid.w * SAMPLES_PER_TILE;
  const height = grid.h * SAMPLES_PER_TILE;
  const tileSize = CELL_SIZE_METERS / SAMPLES_PER_TILE;
  const values = new Uint8Array(width * height * 2);
  const byCell = new Map(lamps.map((lamp) => [
    Math.floor(lamp.z / CELL_SIZE_METERS) * grid.w + Math.floor(lamp.x / CELL_SIZE_METERS), lamp,
  ]));
  const nearby: CeilingLamp[][] = Array.from({ length: grid.w * grid.h }, () => []);
  for (let gy = 0; gy < grid.h; gy += 1) {
    for (let gx = 0; gx < grid.w; gx += 1) {
      if (!isWalkable(grid, gx, gy)) continue;
      const list = nearby[gy * grid.w + gx]!;
      const span = Math.ceil(RADIUS / CELL_SIZE_METERS);
      for (let ly = Math.max(0, gy - span); ly <= Math.min(grid.h - 1, gy + span); ly += 1) {
        for (let lx = Math.max(0, gx - span); lx <= Math.min(grid.w - 1, gx + span); lx += 1) {
          const lamp = byCell.get(ly * grid.w + lx);
          if (lamp) list.push(lamp);
        }
      }
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const gx = Math.floor(x / SAMPLES_PER_TILE);
      const gy = Math.floor(y / SAMPLES_PER_TILE);
      if (!isWalkable(grid, gx, gy)) continue;
      const px = (x + 0.5) * tileSize;
      const pz = (y + 0.5) * tileSize;
      let luminance = 0;
      for (const lamp of nearby[gy * grid.w + gx]!) {
        const distance = Math.hypot(px - lamp.x, pz - lamp.z);
        if (distance >= RADIUS || countWalls(grid, px, pz, lamp.x, lamp.z)) continue;
        const taper = 1 - distance / RADIUS;
        // Softer inverse-square-like falloff preserves readable pools farther
        // down a corridor without turning the whole level into a flat wash.
        luminance += taper * taper / (1 + distance * distance * 0.065);
      }
      const fx = px - gx * CELL_SIZE_METERS;
      const fz = pz - gy * CELL_SIZE_METERS;
      let edge = 0;
      if (!isWalkable(grid, gx - 1, gy)) edge += Math.max(0, 1 - fx / 0.85);
      if (!isWalkable(grid, gx + 1, gy)) edge += Math.max(0, 1 - (CELL_SIZE_METERS - fx) / 0.85);
      if (!isWalkable(grid, gx, gy - 1)) edge += Math.max(0, 1 - fz / 0.85);
      if (!isWalkable(grid, gx, gy + 1)) edge += Math.max(0, 1 - (CELL_SIZE_METERS - fz) / 0.85);
      const index = (y * width + x) * 2;
      values[index] = Math.round(255 * Math.min(1, luminance * 0.78));
      values[index + 1] = Math.round(255 * Math.min(1, edge));
    }
  }
  const texture = new DataTexture(values, width, height, RGFormat);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  const strength = { value: 1 };
  const power = { value: 0.95 };
  const dimensions = new Vector2(grid.w * CELL_SIZE_METERS, grid.h * CELL_SIZE_METERS);
  const hue = new Color(light);

  return {
    strength, power,
    install(material: MeshStandardMaterial, wall: boolean, tone?: readonly [number, number, number]) {
      const surface = tone ? new Vector3(...tone) : undefined;
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, {
          lobbyTexture: { value: texture }, lobbySize: { value: dimensions }, lobbyShadows: strength, lobbyPower: power,
          lobbyHue: { value: hue }, lobbySurface: { value: surface },
        });
        shader.vertexShader = `varying vec3 lobbyPosition;\n${shader.vertexShader}`.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vec4 lobbyPoint = vec4(transformed, 1.0);
          ${wall ? 'lobbyPoint.xyz += normal * 0.28;' : ''}
          #ifdef USE_INSTANCING
            lobbyPoint = instanceMatrix * lobbyPoint;
          #endif
          lobbyPosition = (modelMatrix * lobbyPoint).xyz;
        `);
        shader.fragmentShader = `varying vec3 lobbyPosition;
          uniform sampler2D lobbyTexture;
          uniform vec2 lobbySize;
          uniform float lobbyShadows;
          uniform float lobbyPower;\n${shader.fragmentShader}`.replace('#include <aomap_fragment>', `
          #include <aomap_fragment>
          vec2 lobby = texture2D(lobbyTexture, lobbyPosition.xz / lobbySize).rg;
          float localShade = ${wall ? '0.44 * (1.0 - smoothstep(0.0, 0.46, lobbyPosition.y)) + 0.15 * smoothstep(2.62, 3.0, lobbyPosition.y)' : 'lobby.g * 0.46'};
          float cameraDistance = distance(cameraPosition.xz, lobbyPosition.xz);
          // Keep only a restrained distance trim on direct light. The baked
          // indirect pool is world-space lighting and must not change merely
          // because the camera moved farther away; Fog handles atmospheric fade.
          float farDimming = 1.0 - 0.10 * smoothstep(28.0, 72.0, cameraDistance);
          float localVisibility = 1.0 - lobbyShadows * localShade;
          reflectedLight.directDiffuse *= farDimming * localVisibility;
          reflectedLight.indirectDiffuse += diffuseColor.rgb * lobbyHue * lobby.r * lobbyPower;
          reflectedLight.indirectDiffuse *= localVisibility;
        `);
        shader.fragmentShader = `uniform vec3 lobbyHue;\n${shader.fragmentShader}`;
        if (surface) {
          shader.fragmentShader = `uniform vec3 lobbySurface;\n${shader.fragmentShader}`.replace('#include <map_fragment>', `
            #include <map_fragment>
            diffuseColor.rgb = vec3(dot(diffuseColor.rgb, vec3(0.21, 0.72, 0.07))) * lobbySurface;
          `);
        }
      };
      material.customProgramCacheKey = () => `level-lighting-${Number(wall)}-${Number(!!surface)}`;
    },
    dispose() { texture.dispose(); },
  };
}
