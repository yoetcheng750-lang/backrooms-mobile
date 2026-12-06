import { SPAWN_GRACE_SECONDS, type WorldPosition } from './encounter';
import { countWalls } from './hearing';
import { CELL_SIZE_METERS, isWalkable, type MazeGrid } from './maze';

const MIN_DISTANCE = 7;
const MAX_DISTANCE = 15;
const SEARCH_CELLS = Math.ceil(MAX_DISTANCE / CELL_SIZE_METERS);
const RETRY_SECONDS = 2;
const COOLDOWN_SECONDS = 13;
const VISIBLE_SECONDS = 5;

interface NightmarePresence extends WorldPosition {
  remaining: number;
}

export function createNightmare(grid: MazeGrid, random = Math.random) {
  let elapsed = 0;
  let nextAttempt = SPAWN_GRACE_SECONDS;
  let active: NightmarePresence | undefined;

  return {
    advance(seconds: number, player: WorldPosition, yaw: number, eligible: boolean,
      isLit: (point: WorldPosition) => boolean): NightmarePresence | undefined {
      if (!eligible) {
        if (active) nextAttempt = elapsed + COOLDOWN_SECONDS;
        active = undefined;
        return;
      }
      elapsed += seconds;
      if (active) {
        active.remaining -= seconds;
        if (active.remaining > 0 && !isLit(active) && Math.hypot(active.x - player.x, active.z - player.z) > 2) return active;
        active = undefined;
        nextAttempt = elapsed + COOLDOWN_SECONDS;
      }
      if (elapsed < nextAttempt) return;

      nextAttempt = elapsed + RETRY_SECONDS;
      const gx = Math.floor(player.x / CELL_SIZE_METERS);
      const gz = Math.floor(player.z / CELL_SIZE_METERS);
      const forwardX = Math.cos(yaw);
      const forwardZ = Math.sin(yaw);
      const candidates: WorldPosition[] = [];
      for (let y = gz - SEARCH_CELLS; y <= gz + SEARCH_CELLS; y += 1) {
        for (let x = gx - SEARCH_CELLS; x <= gx + SEARCH_CELLS; x += 1) {
          if (!isWalkable(grid, x, y)) continue;
          const point = { x: (x + 0.5) * CELL_SIZE_METERS, z: (y + 0.5) * CELL_SIZE_METERS };
          const dx = point.x - player.x;
          const dz = point.z - player.z;
          const distance = Math.hypot(dx, dz);
          if (distance < MIN_DISTANCE || distance > MAX_DISTANCE) continue;
          if (forwardX * dx + forwardZ * dz < distance * 0.7) continue;
          if (countWalls(grid, player.x, player.z, point.x, point.z) || isLit(point)) continue;
          candidates.push(point);
        }
      }
      const point = candidates[Math.floor(random() * candidates.length)];
      if (point) active = { ...point, remaining: VISIBLE_SECONDS };
      return active;
    },
  };
}
