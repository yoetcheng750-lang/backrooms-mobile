import { expect, it } from 'vitest';
import { chooseEncounterStart, createEncounter } from './encounter';
import { createEntity, DEFAULT_ENTITY, hasLineOfSight, stepEntity } from './entity';
import { generate, isWalkable, type MazeGrid } from './maze';
import { createPlayer, DEFAULT_PLAYER_CONFIG, stepPlayer } from './player';

function openArena(): MazeGrid {
  return { w: 30, h: 30, cells: new Uint8Array(900).fill(1), spawn: { x: 5, y: 5 }, exits: [] };
}

it('60 秒前没有实体，满 60 秒以玩家当时的位置为中心刷新一次', () => {
  const encounter = createEncounter(openArena(), 2, undefined, () => 0.3);
  const originalSpawn = { x: 16.5, z: 16.5 };
  const player = { x: 51.5, z: 54.8 };
  expect(encounter.advance(59.5, originalSpawn)).toBeUndefined();
  expect(encounter.advance(0.25, player)).toBeUndefined();
  const spawned = encounter.advance(0.25, player)!;
  expect(encounter.spawn).toEqual({ x: spawned.x, z: spawned.z });
  expect(Math.abs(Math.hypot(spawned.x - player.x, spawned.z - player.z) - 20)).toBeLessThanOrEqual(2);
  expect(encounter.advance(10, originalSpawn)).toBe(spawned);
});

it('死亡后重置保护和 AI，并留出旧刷新点与遇袭位置的距离', () => {
  const grid = openArena();
  const player = { x: 48, z: 48 };
  const first = createEncounter(grid, 2, undefined, () => 0);
  const entity = first.advance(60, player)!;
  entity.mode = 'grab';
  entity.alert = 1;
  const retry = createEncounter(grid, 2, { spawnedAt: first.spawn!, caughtAt: player }, () => 0);
  expect(retry.advance(59, player)).toBeUndefined();
  const next = retry.advance(1, player)!;
  expect(next.mode).toBe('patrol');
  expect(next.alert).toBe(0);
  expect(Math.hypot(next.x - entity.x, next.z - entity.z)).toBeGreaterThanOrEqual(8);
  expect(Math.hypot(next.x - player.x, next.z - player.z)).toBeGreaterThanOrEqual(18);
});

it('可用时优先墙后刷新，极小空间找不到安全位置时继续等待', () => {
  const grid = generate(20261205, { w: 44, h: 58 });
  const cell = { x: 2, y: 2 };
  const player = { x: 7.5, z: 7.5 };
  const target = chooseEncounterStart(grid, player, undefined, () => 0)!;
  expect(isWalkable(grid, target.x, target.y)).toBe(true);
  expect(hasLineOfSight(grid, cell, target)).toBe(false);
  const tiny = { w: 4, h: 4, cells: new Uint8Array(16).fill(1), exits: [], spawn: { x: 1, y: 1 } };
  expect(createEncounter(tiny, 5).advance(60, { x: 4.5, z: 4.5 })).toBeUndefined();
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
