import { describe, expect, it } from 'vitest';
import { createRescueCooldowns, createRescueSession, RESCUE_COOLDOWN_MS, RESCUE_STORE_KEY } from './rescue';
import { achievementById, evaluateAchievements } from './achievements';
import { loadingPresentation, loadingMinimum } from './loading';
import { createEntity, repelAfterAttack } from './entity';
import { isWalkable, type MazeGrid } from './maze';

describe('independent rescue systems', () => {
  it('high BPM never grants entity protection; attack is independent of BPM', () => {
    const rescue = createRescueSession(createRescueCooldowns(), 'calm');
    expect(rescue.onHeartRate(189.99, true)).toBe(false);
    expect(rescue.onHeartRate(190, true)).toBe(true);
    expect(rescue.protection).toBe(0);
    expect(rescue.onAttack()).toBe('activated');
    expect(rescue.protection).toBe(10);
  });
  it('contact frame, god mode or other ineligible conditions cannot activate will', () => {
    const rescue = createRescueSession(createRescueCooldowns(), 'calm');
    expect(rescue.onHeartRate(200, false)).toBe(false);
    expect(rescue.onAttack()).toBe('activated');
    expect(rescue.onHeartRate(200, true)).toBe(false);
    rescue.advance(10);
    expect(rescue.onHeartRate(200, true)).toBe(true);
  });
  it('repeated attacks do not extend the ten-second window or bypass cooldown', () => {
    let now = 1000;
    const rescue = createRescueSession(createRescueCooldowns(undefined, () => now), 'calm');
    expect(rescue.onAttack()).toBe('activated');
    rescue.advance(9);
    expect(rescue.onAttack()).toBe('protected');
    expect(rescue.protection).toBe(1);
    rescue.advance(1);
    expect(rescue.onAttack()).toBe('unprotected');
    now += RESCUE_COOLDOWN_MS - 1;
    expect(rescue.onAttack()).toBe('unprotected');
    now++;
    expect(rescue.onAttack()).toBe('activated');
  });
  it('cooldown persists across sessions and app reloads with separate deadlines', () => {
    const data = new Map<string, string>();
    const storage = {getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => {data.set(key, value);}};
    let now = 1000;
    const first = createRescueSession(createRescueCooldowns(storage, () => now), 'calm');
    expect(first.onHeartRate(200, true)).toBe(true);
    now += 3000;
    expect(first.onAttack()).toBe('activated');
    const next = createRescueSession(createRescueCooldowns(storage, () => now), 'calm');
    expect(next.onHeartRate(200, true)).toBe(false);
    expect(next.onAttack()).toBe('unprotected');
    now = 1000 + RESCUE_COOLDOWN_MS;
    expect(next.onHeartRate(200, true)).toBe(true);
    expect(next.onAttack()).toBe('unprotected');
    now += 3000;
    expect(next.onAttack()).toBe('activated');
  });
  it('a continuous high-rate episode cannot repeatedly activate after cooldown', () => {
    let now = 0;
    const rescue = createRescueSession(createRescueCooldowns(undefined, () => now), 'calm');
    expect(rescue.onHeartRate(190, true)).toBe(true);
    now += RESCUE_COOLDOWN_MS;
    expect(rescue.onHeartRate(200, true)).toBe(false);
    expect(rescue.onHeartRate(150, false)).toBe(false);
    expect(rescue.onHeartRate(190, true)).toBe(true);
  });
  it('bad storage is safe and preserves in-memory cooldown', () => {
    const storage = { getItem: () => '{', setItem: () => { throw Error('quota'); } };
    const cooldowns = createRescueCooldowns(storage, () => 1000);
    expect(cooldowns.use('lastStand')).toBe(true);
    expect(cooldowns.use('lastStand')).toBe(false);
  });
  it('invalid deadline is bounded and cannot lock rescue forever', () => {
    let now = 1000;
    const storage = { getItem: (key: string) => key === RESCUE_STORE_KEY ? '{"lastStand":1e30,"survivalWill":null}' : null, setItem: () => {} };
    const cooldowns = createRescueCooldowns(storage, () => now);
    expect(cooldowns.use('lastStand')).toBe(false);
    expect(cooldowns.use('survivalWill')).toBe(true);
    now += RESCUE_COOLDOWN_MS;
    expect(cooldowns.use('lastStand')).toBe(true);
  });
  it('old achievement ID is retained and only the survival-will signal awards it', () => {
    const signals = {travelled:0, openedContainers:0, hidInNiche:false, pickedWrench:false, chasedByEntity:false, restoredPower:false, escapedLevel:false, banishedNightmare:false, survivalWill:false};
    expect(evaluateAchievements(signals)).not.toContain('last-stand');
    expect(evaluateAchievements({...signals,survivalWill:true})).toContain('last-stand');
    expect(achievementById('last-stand').name).toBe('我还不能在这里倒下');
  });
  it('knockback stays on a walkable segment instead of crossing a wall', () => {
    const grid: MazeGrid = {w:7,h:5,cells:new Uint8Array(35),spawn:{x:2,y:2},exits:[]};
    for (let x=1;x<=3;x++) grid.cells[2*grid.w+x]=1;
    const state = createEntity(grid,{x:3,y:2},1);
    state.grabbed = true; state.memory = 3;
    repelAfterAttack(grid,state,{x:8.9,z:7.5});
    expect(isWalkable(grid,Math.floor(state.x/3),Math.floor(state.z/3))).toBe(true);
    expect(state.x).toBeLessThan(12);
    expect(state.grabbed).toBe(false);
    expect(state.memory).toBe(0);
    expect(state.spawnProtection).toBeGreaterThanOrEqual(.5);
  });
});
describe('minimum loading presentation', () => {
  it('normal and forced are 4 and 10 seconds respectively', () => {
    expect(loadingMinimum('normal')).toBe(4_000);
    expect(loadingMinimum('forced')).toBe(10000);
    for (const mode of ['normal','forced'] as const) {
      const minimum = loadingMinimum(mode);
      expect(loadingPresentation(mode, minimum-1, true).done).toBe(false);
      expect(loadingPresentation(mode, minimum, true).done).toBe(true);
      expect(loadingPresentation(mode, minimum, true).progress).toBe(1);
      expect(loadingPresentation(mode, minimum+1000, false).done).toBe(false);
      expect(loadingPresentation(mode, minimum+1000, false).progress).toBeLessThan(1);
    }
  });
});

describe('difficulty rescue gate', () => {
  it('hard mode disables both rescues without consuming either cooldown', () => {
    const cooldowns = createRescueCooldowns();
    const hard = createRescueSession(cooldowns, 'nightmare');
    expect(hard.onHeartRate(200, true)).toBe(false);
    expect(hard.onAttack()).toBe('unprotected');
    expect(hard.protection).toBe(0);
    const normal = createRescueSession(cooldowns, 'standard');
    expect(normal.onHeartRate(200, true)).toBe(true);
    expect(normal.onAttack()).toBe('unprotected');
    expect(createRescueSession(cooldowns,'calm').onAttack()).toBe('activated');
  });
  it('easy mode retains both rescues', () => {
    const easy = createRescueSession(createRescueCooldowns(), 'calm');
    expect(easy.onHeartRate(190, true)).toBe(true);
    expect(easy.onAttack()).toBe('activated');
  });
});
