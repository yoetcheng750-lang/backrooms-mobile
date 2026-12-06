import { expect, it } from 'vitest';
import { chooseEncounterStart, createEncounter } from './encounter';
import { createEntity, DEFAULT_ENTITY, hasLineOfSight, stepEntity } from './entity';
import { reachableCells } from './level';
import { generate, type MazeGrid } from './maze';
import { createPlayer, DEFAULT_PLAYER_CONFIG, stepPlayer } from './player';

function openArena(): MazeGrid {
  return { w: 30, h: 30, cells: new Uint8Array(900).fill(1), spawn: { x: 5, y: 5 }, exits: [] };
}

it('满 60 秒后，优先在约 20 米的可达墙后刷新', () => {
  const grid = openArena();
  grid.spawn = { x: 10, y: 13 };
  for (let y = 7; y <= 19; y += 1) grid.cells[y * grid.w + 13] = 0;
  const player = { x: 31.5, z: 40.5 };
  const encounter = createEncounter(grid, 2, undefined, () => 0.3);
  expect(encounter.advance(59.5, player)).toBeUndefined();
  expect(encounter.protectionLeft).toBeCloseTo(0.5, 4);
  expect(encounter.advance(0.25, player)).toBeUndefined();
  const spawned = encounter.advance(0.25, player)!;
  const direct = Math.hypot(spawned.x - player.x, spawned.z - player.z);
  expect(direct).toBeGreaterThanOrEqual(18);
  expect(direct).toBeLessThanOrEqual(22);
  const paths = reachableCells(grid, grid.spawn.x, grid.spawn.y);
  expect((paths.get(`${Math.floor(spawned.x / 3)},${Math.floor(spawned.z / 3)}`) ?? 0) * 3).toBeGreaterThanOrEqual(18);
  expect(hasLineOfSight(grid,
    { x: Math.floor(player.x / 3), y: Math.floor(player.z / 3) },
    { x: Math.floor(spawned.x / 3), y: Math.floor(spawned.z / 3) },
  )).toBe(false);
  expect(spawned.spawnProtection).toBeCloseTo(4, 5);
  expect(encounter.spawn).toEqual({ x: spawned.x, z: spawned.z });
  expect(encounter.advance(10, player)).toBe(spawned);
});

it('死亡后重置保护和 AI，并留出旧刷新点与遇袭位置的距离', () => {
  const grid = generate(20261205, { w: 44, h: 58 });
  const player = { x: (grid.spawn.x + 0.5) * 3, z: (grid.spawn.y + 0.5) * 3 };
  const first = createEncounter(grid, 2, undefined, () => 0.3);
  const entity = first.advance(60, player)!;
  entity.mode = 'grab';
  entity.alert = 1;
  const retry = createEncounter(grid, 2, { spawnedAt: first.spawn!, caughtAt: player }, () => 0.3);
  expect(retry.advance(59, player)).toBeUndefined();
  const next = retry.advance(1, player)!;
  expect(next.mode).toBe('patrol');
  expect(next.alert).toBe(0);
  expect(next.spawnProtection).toBe(4);
  expect(Math.hypot(next.x - entity.x, next.z - entity.z)).toBeGreaterThanOrEqual(8);
  expect(Math.hypot(next.x - player.x, next.z - player.z)).toBeGreaterThanOrEqual(18);
});

it('开阔区也能刷新，空间不足时继续等待', () => {
  const tiny = { w: 4, h: 4, cells: new Uint8Array(16).fill(1), exits: [], spawn: { x: 1, y: 1 } };
  expect(createEncounter(tiny, 5).advance(60, { x: 4.5, z: 4.5 })).toBeUndefined();
  const open = { w: 40, h: 40, cells: new Uint8Array(1600).fill(1), exits: [], spawn: { x: 20, y: 20 } };
  const point = chooseEncounterStart(open, { x: 61.5, z: 61.5 }, undefined, () => 0.4)!;
  expect(Math.abs(Math.hypot(point.x * 3 - 60, point.y * 3 - 60) - 20)).toBeLessThanOrEqual(2);
});

it('追逐速度高于快走、低于玩家冲刺', () => {
  expect(DEFAULT_ENTITY.chaseSpeed).toBeGreaterThan(DEFAULT_PLAYER_CONFIG.jogSpeed);
  expect(DEFAULT_ENTITY.chaseSpeed).toBeLessThan(DEFAULT_PLAYER_CONFIG.runSpeed);
});

it('开阔路面上，全速奔跑的玩家能拉开实际追逐距离', () => {
  const grid = openArena();
  const enemy = createEntity(grid, { x: 2, y: 5 });
  const player = createPlayer(grid);
  const initialGap = player.x - enemy.x;
  for (let i = 0; i < 90; i += 1) {
    stepPlayer(grid, player, { forward: 1, strafe: 0, yaw: 0, sprint: true, crouch: false }, 1 / 60);
    stepEntity(grid, enemy, player, 1, 1 / 60);
  }
  expect(enemy.grabbed).toBe(false);
  expect(enemy.mode).toBe('chase');
  expect(player.x - enemy.x).toBeGreaterThan(initialGap + 0.6);
});

it('真正游玩时只在 20–50 米的视野外刷新，并且不会回收追逐中的实体', () => {
  const grid = openArena();
  const player = { x: 46.5, z: 46.5 };
  const encounter = createEncounter(grid, 42, undefined, () => .25, 'hound');
  const entity = encounter.advance(60, player, 0)!;
  expect(entity).toBeDefined();
  const distance = Math.hypot(entity.x - player.x, entity.z - player.z);
  expect(distance).toBeGreaterThanOrEqual(20);
  expect(distance).toBeLessThanOrEqual(50);
  expect((entity.x-player.x)/distance).toBeLessThanOrEqual(.68);
  entity.mode = 'chase';
  expect(encounter.advance(1, {x: 190,z:190}, 0)).toBe(entity);
  entity.mode = 'patrol';
  expect(encounter.advance(1, {x: 190,z:190}, 0)).toBeUndefined();
});
