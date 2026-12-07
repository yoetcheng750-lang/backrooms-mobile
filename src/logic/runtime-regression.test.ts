import { expect, it } from 'vitest';
import { InteractRegistry } from './interact';
import { QuestLog, savedObjectiveIds } from './quest';
import { createSessionScope } from './session';
import type { MazeGrid } from './maze';

it('任务事件在前置状态提交后才发布，异常 UI 不会阻断后续任务', () => {
  const errors: unknown[] = [];
  const q = new QuestLog([{ id: 'q', title: '测试', steps: [
    { id: 'power', text: '供电' }, { id: 'exit', text: '出口', requires: ['power'] },
  ] }], e => errors.push(e));
  const observed: string[] = [];
  q.onChange(() => { throw Error('UI 音效失败'); });
  q.onChange(event => { if (event.type === 'progress') observed.push(q.currentStep('q')?.def.id ?? ''); });
  expect(q.advance('q', 'power')).toBe(true);
  expect(observed).toEqual(['exit']);
  expect(errors.length).toBeGreaterThan(0);
  expect(q.complete('q', 'exit')).toBe(true);
  expect(q.get('q')?.done).toBe(true);
});

it('成功交互后立即清除目标，真实时间冷却，异常 dt 不会永久锁定物件', () => {
  const grid: MazeGrid = { w: 4, h: 4, cells: new Uint8Array(16).fill(1), spawn: {x:1,y:1}, exits: [] };
  const registry = new InteractRegistry(); let used = 0;
  registry.add({id:'test', x: 5, z: 4.5, radius: 2, cooldown: .5, label: () => '开门', onInteract: () => { used++; return true; }});
  expect(registry.update(grid,4.5,4.5,0,0)?.label).toBe('开门');
  expect(registry.trigger()).toBe('开门');
  expect(registry.target).toBeNull();
  expect(registry.trigger()).toBeNull();
  expect(registry.update(grid,4.5,4.5,0,NaN)).toBeNull();
  expect(registry.update(grid,4.5,4.5,0,.49)).toBeNull();
  expect(registry.update(grid,4.5,4.5,0,.02)?.label).toBe('开门');
  expect(registry.trigger()).toBe('开门');
  expect(used).toBe(2);
});

it('释放器和错误日志同时抛错也不影响剩余资源释放', () => {
  const order: string[] = [];
  const scope = createSessionScope(() => { throw Error('日志异常'); });
  scope.cleanups.push(() => order.push('first'), () => { throw Error('释放异常'); }, () => order.push('last'));
  expect(scope.release()).toBe(true);
  expect(order).toEqual(['last','first']);
  expect(scope.cleanups.length).toBe(0);
});


it('interaction revalidates its label and discards a replaced target before triggering', () => {
  const grid: MazeGrid = { w: 4, h: 4, cells: new Uint8Array(16).fill(1), spawn: {x:1,y:1}, exits: [] };
  const registry = new InteractRegistry(); let used = 0; let label: string | null = '旧提示';
  const item = {id:'door',x:5,z:4.5,radius:2,label:()=>label,onInteract:()=>{used++;return true;}};
  registry.add(item); registry.update(grid,4.5,4.5,0,0); label=null;
  expect(registry.trigger()).toBeNull(); expect(used).toBe(0); expect(registry.target).toBeNull();
  label='旧提示'; registry.update(grid,4.5,4.5,0,0); label='新提示';
  expect(registry.trigger()).toBe('新提示'); expect(used).toBe(1);
  registry.update(grid,4.5,4.5,0,1); registry.add({...item,label:()=> '替换'});
  expect(registry.trigger()).toBeNull(); expect(used).toBe(1);
});

it('blocks interactions when a short ray grazes a solid corner between its endpoints', () => {
  const grid: MazeGrid = { w: 2, h: 2, cells: new Uint8Array([1, 0, 1, 1]), spawn: { x: 0, y: 0 }, exits: [] };
  const registry = new InteractRegistry();
  registry.add({ id: 'switch', x: 3.6, z: 3.75, radius: 2.5, label: () => '开关', onInteract: () => true });
  expect(registry.update(grid, 2.8, 2.6, 1, 0)).toBeNull();
  expect(registry.update(grid, 2.8, 3.1, 1, 0)?.label).toBe('开关');
});

it('old task counts fill in missing props without reopening or duplicating recorded progress', () => {
  const ids = ['isolation-1', 'isolation-2'];
  expect(savedObjectiveIds(ids, { 'isolation-2': 'active' }, 1)).toEqual(['isolation-2']);
  expect(savedObjectiveIds(ids, undefined, 1)).toEqual(['isolation-1']);
  expect(savedObjectiveIds(ids, { 'isolation-2': 'active' }, 2)).toEqual(['isolation-2', 'isolation-1']);
  expect(savedObjectiveIds(ids, { 'isolation-1': 'idle' }, 1)).toEqual(['isolation-2']);
});
