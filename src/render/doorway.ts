import { BufferGeometry, Float32BufferAttribute, PlaneGeometry } from 'three';
import { CELL_SIZE_METERS } from '../logic/maze';

export const DOOR_FRAME_WIDTH = 1.5;
export const DOOR_FRAME_HEIGHT = 2.3;
const OPENING_WIDTH = 1.4;
const OPENING_HEIGHT = 2.23;

/** In local wall space, preserve wallpaper UVs around the opening. */
export function createDoorway(wallHeight: number, width = OPENING_WIDTH, height = OPENING_HEIGHT): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const half = CELL_SIZE_METERS / 2;
  const opening = width / 2;
  const sections = [
    [-half, -opening, 0, wallHeight],
    [opening, half, 0, wallHeight],
    [-opening, opening, height, wallHeight],
  ] as const;
  for (const [left, right, bottom, top] of sections) {
    for (const [x, y] of [[left, bottom], [right, bottom], [right, top], [left, bottom], [right, top], [left, top]] as const) {
      positions.push(x, y, 0);
      normals.push(0, 0, 1);
      uvs.push((x + half) / CELL_SIZE_METERS, y / wallHeight);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  return geometry;
}

export function createDoorwayBacking(): PlaneGeometry {
  return new PlaneGeometry(OPENING_WIDTH + 0.45, OPENING_HEIGHT + 0.35);
}
