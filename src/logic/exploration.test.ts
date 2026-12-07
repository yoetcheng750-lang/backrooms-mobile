import { describe, it, expect } from 'vitest';
import { addExploration, anomalyDestination, BehaviourLog, createResolutionController, createScareClock, parseSeed, pocketAt, seededRandom, surfaceAt } from './exploration';
import { createLevel, reachableCells } from './level';
import { generate, CELL_SIZE_METERS, isWalkable } from './maze';
import { openLevels } from './levels';
import { CAUSE_LABELS, DEATH_ADVICE } from './operations';

describe('exploration integration invariants', () => {
  it('keeps original rows and objectives; generated pockets are isolated and internally reachable (96 layouts)', () => {
    for (const map of openLevels()) for (let seed = 0; seed < 32; seed++) {
      const grid = generate(seed, map.size, map.style);
      const level = createLevel(grid, grid.spawn.x, grid.spawn.y, map, seed);
      const result = addExploration(grid, level, seed);
      expect(result.grid.cells.slice(0, grid.cells.length)).toEqual(grid.cells);
      expect(result.level.props.slice(0, level.props.length)).toEqual(level.props);
      expect(result.pockets).toHaveLength(map.id === 'level-2' ? 2 : 1);
      const walkable = { ...result.grid, cells: result.grid.cells.slice() };
      if (grid.warehouseExit) { const gate = grid.warehouseExit.gate; walkable.cells[gate.y * grid.w + gate.x] = 0; }
      const reachable = reachableCells(walkable, grid.spawn.x, grid.spawn.y);
      const key = (p: {x:number; z:number}) => `${Math.floor(p.x / CELL_SIZE_METERS)},${Math.floor(p.z / CELL_SIZE_METERS)}`;
      for (const p of result.pockets) {
        expect(reachable.has(key(p.entry))).toBe(true);
        expect(reachable.has(key(p.inside))).toBe(false);
        const inner = reachableCells(result.grid, Math.floor(p.inside.x / CELL_SIZE_METERS), Math.floor(p.inside.z / CELL_SIZE_METERS));
        expect(inner.has(key(p.exit))).toBe(true);
        expect(pocketAt(result.pockets, p.inside)?.id).toBe(p.id);
        for (const prop of result.level.props.filter(prop => prop.id.startsWith(`explore-${p.id}-`) && !prop.id.endsWith('-entry'))) expect(inner.has(key(prop))).toBe(true);
      }
      expect(addExploration(grid, level, seed).pockets).toEqual(result.pockets);
    }
  }, 30000);
  it('accepts unsigned map seeds only', () => {
    expect(parseSeed('0')).toBe(0); expect(parseSeed('4294967295')).toBe(4294967295);
    for (const bad of ['', '-1', '1.2', '4294967296', '1e3', 'abc']) expect(parseSeed(bad)).toBeUndefined();
  });
  it('does not count paused or ineligible scare time', () => {
    const clock = createScareClock(() => 0);
    expect(clock.advance(100, false)).toBeUndefined(); expect(clock.advance(29, true)).toBeUndefined();
    expect(clock.advance(1, true)).toBe('shadow'); expect(clock.advance(1, true)).toBeUndefined();
  });
  it('uses bounded hysteresis for dynamic resolution', () => {
    const controller = createResolutionController();
    expect(controller.sample(10, 60, 1, true)).toBe(1);
    controller.sample(10, 60, 1, true); expect(controller.sample(10, 60, 1, true)).toBe(.9);
    for (let i = 0; i < 60; i++) controller.sample(10, 60, 1, true);
    expect(controller.sample(10, 60, 1, true)).toBe(.6);
    for (let i = 0; i < 12; i++) controller.sample(60, 60, 1, true);
    expect(controller.sample(60, 60, 1, true)).toBe(.7);
    expect(controller.sample(10, 60, 1, false)).toBe(1);
  });
  it('logs transitions only and limits the ring buffer', () => {
    const log = new BehaviourLog(); log.observe('bacteria', 'idle', 0, 10); log.observe('bacteria', 'idle', 1, 9);
    expect(log.text().split('\n')).toHaveLength(1);
    for (let i=0;i<100;i++) log.observe('bacteria', i%2?'chase':'search', i, 4);
    expect(log.text().split('\n')).toHaveLength(60);
  });
  it('restricts anomaly displacement to walkable local cells', () => {
    const grid = generate(100, 32, 'lobby'); const position = {x:(grid.spawn.x+.5)*3,z:(grid.spawn.y+.5)*3};
    const dest = anomalyDestination(grid, position, [], seededRandom(1));
    expect(dest).toBeDefined(); expect(isWalkable(grid, Math.floor(dest!.x/3), Math.floor(dest!.z/3))).toBe(true);
    expect(Math.hypot(dest!.x-position.x,dest!.z-position.z)).toBeLessThanOrEqual(9);
  });
  it('has surface categories and advice for every known death cause', () => {
    expect(surfaceAt('lobby', 0, 0)).toBe('carpet');
    expect(new Set(Array.from({length:30}, (_, i)=>surfaceAt('service',i*3,0))).size).toBe(3);
    expect(Object.keys(DEATH_ADVICE).sort()).toEqual(Object.keys(CAUSE_LABELS).sort());
  });
});
