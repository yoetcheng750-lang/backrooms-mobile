import { expect, it } from 'vitest';
import { InteractRegistry } from './interact';
import { QuestLog } from './quest';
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
