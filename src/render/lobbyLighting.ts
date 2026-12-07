import { Color, DataTexture, LinearFilter, MeshStandardMaterial, RGFormat, Vector2, Vector3 } from 'three';
import { CELL_SIZE_METERS, isWalkable, type MazeGrid } from '../logic/maze';
import { countWalls } from '../logic/hearing';

export interface CeilingLamp {
  x: number;
  z: number;
  flicker: boolean;
}

/** Stable, position-derived seed: repeatable across save loads and map regeneration. */
export function lampSeed(lamp: Pick<CeilingLamp, 'x' | 'z'>): number {
  const gx = Math.round(lamp.x / CELL_SIZE_METERS - 0.5);
  const gy = Math.round(lamp.z / CELL_SIZE_METERS - 0.5);
  let value = Math.imul(gx + 1, 0x9e3779b1) ^ Math.imul(gy + 1, 0x85ebca6b);
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  return value >>> 0;
}

/** Malfunctioning lamps stutter briefly; a small subset also has a short blackout per long cycle. */
export function lampOutput(lamp: CeilingLamp, elapsed: number): number {
  if (!lamp.flicker) return 1;
  const seed = lampSeed(lamp);
  const period = 19 + seed % 11;
  const phase = ((seed >>> 8) % 1000) / 1000 * period;
  const cycle = ((Math.max(0, elapsed) + phase) % period + period) % period;
  const hasBlackout = seed % 4 === 3;
  const blackoutDuration = 2.2 + ((seed >>> 5) % 13) / 10;
  if (hasBlackout && cycle >= period - blackoutDuration) return 0;

  const flutterStart = 1.8 + ((seed >>> 12) % 70) / 10;
  const flutter = cycle - flutterStart;
  if (flutter >= 0 && flutter < 0.62) {
    if (flutter < 0.08) return 0.42;
    if (flutter < 0.17) return 0.96;
    if (flutter < 0.25) return 0.28;
    if (flutter < 0.39) return 0.84;
    if (flutter < 0.5) return 0.62;
    return 1;
  }

  return 1;
}

const SAMPLES_PER_TILE = 6;
const RADIUS = 10;

/**
 * Bake low-level average lamp fill and a compact corner/contact AO field.
 * Dynamic bulbs and the limited active PointLights carry the visible flicker;
 * this static texture deliberately remains a quiet underlay to avoid per-frame uploads.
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
        luminance += taper * taper / (1 + distance * distance * 0.095);
      }

      const fx = px - gx * CELL_SIZE_METERS;
      const fz = pz - gy * CELL_SIZE_METERS;
      let ao = 0;
      const left = !isWalkable(grid, gx - 1, gy);
      const right = !isWalkable(grid, gx + 1, gy);
      const back = !isWalkable(grid, gx, gy - 1);
      const front = !isWalkable(grid, gx, gy + 1);
      if (left) ao += Math.max(0, 1 - fx / 0.9) * 0.34;
      if (right) ao += Math.max(0, 1 - (CELL_SIZE_METERS - fx) / 0.9) * 0.34;
      if (back) ao += Math.max(0, 1 - fz / 0.9) * 0.34;
      if (front) ao += Math.max(0, 1 - (CELL_SIZE_METERS - fz) / 0.9) * 0.34;
      if ((left || right) && (back || front)) ao += 0.18;

      const index = (y * width + x) * 2;
      values[index] = Math.round(255 * Math.min(0.72, luminance * 0.72));
      values[index + 1] = Math.round(255 * Math.min(1, ao));
    }
  }
  const texture = new DataTexture(values, width, height, RGFormat);
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  const strength = { value: 1 };
  const power = { value: 0.68 };
  const blackout = { value: new Vector3(0,0,0) };
  const dimensions = new Vector2(grid.w * CELL_SIZE_METERS, grid.h * CELL_SIZE_METERS);
  const hue = new Color(light);

  return {
    strength, power, blackout,
    install(material: MeshStandardMaterial, role: 'wall' | 'floor' | 'ceiling', tone?: readonly [number, number, number]) {
      const wall = role === 'wall';
      const fillFactor = role === 'wall' ? '1.0' : role === 'floor' ? '0.68' : '0.22';
      const surface = tone ? new Vector3(...tone) : undefined;
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, {
          lobbyTexture: { value: texture }, lobbySize: { value: dimensions }, lobbyShadows: strength, lobbyPower: power, lobbyBlackout: blackout,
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
          uniform float lobbyPower;
          uniform vec3 lobbyBlackout;\n${shader.fragmentShader}`.replace('#include <aomap_fragment>', `
          #include <aomap_fragment>
          vec2 lobby = texture2D(lobbyTexture, lobbyPosition.xz / lobbySize).rg;
          float bakedAO = clamp(lobby.g, 0.0, 1.0);
          float localShade = ${wall ? '0.38 * (1.0 - smoothstep(0.0, 0.46, lobbyPosition.y)) + 0.14 * smoothstep(2.62, 3.0, lobbyPosition.y) + bakedAO * 0.24' : 'bakedAO * 0.62'};
          float farDimming = 1.0 - 0.39 * smoothstep(12.0, 56.0, distance(cameraPosition.xz, lobbyPosition.xz));
          float localVisibility = 1.0 - lobbyShadows * localShade;
          // Do not attenuate direct lighting here: the player's flashlight keeps its authored intensity.
          float blackoutFactor = lobbyBlackout.z > 0.0 ? mix(0.06, 1.0, smoothstep(lobbyBlackout.z * 0.65, lobbyBlackout.z, distance(lobbyPosition.xz, lobbyBlackout.xy))) : 1.0;
          reflectedLight.indirectDiffuse += diffuseColor.rgb * lobbyHue * lobby.r * lobbyPower * ${fillFactor} * blackoutFactor;
          reflectedLight.indirectDiffuse *= localVisibility * farDimming;
        `);
        shader.fragmentShader = `uniform vec3 lobbyHue;\n${shader.fragmentShader}`;
        if (surface) {
          shader.fragmentShader = `uniform vec3 lobbySurface;\n${shader.fragmentShader}`.replace('#include <map_fragment>', `
            #include <map_fragment>
            diffuseColor.rgb = vec3(dot(diffuseColor.rgb, vec3(0.21, 0.72, 0.07))) * lobbySurface;
          `);
        }
      };
      material.customProgramCacheKey = () => `level-lighting-${role}-${Number(!!surface)}`;
    },
    dispose() { texture.dispose(); },
  };
}
