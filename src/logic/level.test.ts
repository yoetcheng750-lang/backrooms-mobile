import { describe, expect, it } from 'vitest';
import { generate, CELL_SIZE_METERS } from './maze';
import { createLevel0, placeLevel, reachableCells, validateLevel } from './level';
import { addItem, countItem, createInventory, cycleSlot, hasItem, removeItem, SLOT_COUNT } from './inventory';
import { QuestLog, type QuestDef } from './quest';
import { InteractRegistry, type Interactable } from './interact';

function makeGrid(size = 40) {
  return generate(12345, size);
}

describe('关卡生成', () => {
  it('所有物件都落在可达区域', () => {
    const grid = makeGrid();
    const spawn = grid.spawn;
    const level = createLevel0(grid, spawn.x, spawn.y, 7);
    const result = validateLevel(grid, spawn.x, spawn.y, level);

    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('生成两个配电箱、一个总闸和预设出口候选', () => {
    const grid = makeGrid();
    const spawn = grid.spawn;
    const level = createLevel0(grid, spawn.x, spawn.y, 3);

    expect(level.props.filter((p) => p.kind === 'breaker')).toHaveLength(2);
    expect(level.props.filter((p) => p.kind === 'mains')).toHaveLength(1);
    expect(level.exitOptions.length).toBeGreaterThan(0);
    expect(level.props.filter((p) => p.kind === 'exit').every(p => p.dynamic)).toBe(true);
    expect(level.props.filter((p) => p.kind === 'locker').length).toBeGreaterThan(0);
  });

  it('不同种子会摆出不同位置，但始终合法', () => {
    const grid = makeGrid(48);
    const spawn = grid.spawn;
    const a = placeLevel(grid, spawn.x, spawn.y, 1);
    const b = placeLevel(grid, spawn.x, spawn.y, 99);

    expect(a.props.length).toBe(b.props.length);
    const exitA = a.props.find((p) => p.kind === 'exit')!;
    const exitB = b.props.find((p) => p.kind === 'exit')!;
    expect(exitA.x === exitB.x && exitA.z === exitB.z).toBe(false);
  });

  it('可达集合至少覆盖出生点', () => {
    const grid = makeGrid(24);
    const spawn = grid.spawn;
    const reach = reachableCells(grid, spawn.x, spawn.y);
    expect(reach.size).toBeGreaterThan(0);
    expect(reach.has(`${spawn.x},${spawn.y}`)).toBe(true);
  });

  it('物件不会落在墙里', () => {
    const grid = makeGrid();
    const spawn = grid.spawn;
    const level = createLevel0(grid, spawn.x, spawn.y, 11);

    for (const prop of level.props) {
      const cx = Math.floor(prop.x / CELL_SIZE_METERS);
      const cy = Math.floor(prop.z / CELL_SIZE_METERS);
      const reach = reachableCells(grid, spawn.x, spawn.y);
      expect(reach.has(`${cx},${cy}`)).toBe(true);
    }
  });
});

describe('任务系统', () => {
  const defs: QuestDef[] = [
    {
      id: 'q',
      title: '测试',
      steps: [
        { id: 'a', text: '做 A', need: 2 },
        { id: 'b', text: '做 B', requires: ['a'] },
      ],
    },
  ];

  it('前置未满足时不能推进', () => {
    const log = new QuestLog(defs);
    expect(log.advance('q', 'b')).toBe(false);
    expect(log.isStepDone('q', 'b')).toBe(false);
  });

  it('计数到 need 才完成', () => {
    const log = new QuestLog(defs);
    log.advance('q', 'a');
    expect(log.isStepDone('q', 'a')).toBe(false);
    log.advance('q', 'a');
    expect(log.isStepDone('q', 'a')).toBe(true);
  });

  it('前置完成后自动解锁并可以完成整条任务', () => {
    const log = new QuestLog(defs);
    const events: string[] = [];
    log.onChange((e) => events.push(e.type));

    log.advance('q', 'a', 2);
    expect(log.advance('q', 'b')).toBe(true);
    expect(log.get('q')!.done).toBe(true);
    expect(events).toContain('unlocked');
    expect(events).toContain('quest-done');
  });

  it('summary 返回正确的完成数', () => {
    const log = new QuestLog(defs);
    log.advance('q', 'a', 2);
    expect(log.summary('q')).toEqual({ done: 1, total: 2 });
  });
});

describe('背包', () => {
  it('堆叠到上限后开新格', () => {
    const inv = createInventory();
    addItem(inv, 'battery', 3);
    addItem(inv, 'battery', 3);
    expect(countItem(inv, 'battery')).toBe(6);
    expect(inv.slots.filter((s) => s?.id === 'battery')).toHaveLength(2);
  });

  it('背包满时返回实际加入数量', () => {
    const inv = createInventory();
    for (let i = 0; i < SLOT_COUNT; i += 1) addItem(inv, 'key', 1);
    const added = addItem(inv, 'battery', 2);
    expect(added).toBe(0);
  });

  it('移除会清空空格', () => {
    const inv = createInventory();
    addItem(inv, 'almond_water', 2);
    expect(removeItem(inv, 'almond_water', 2)).toBe(true);
    expect(inv.slots.every((s) => s === null)).toBe(true);
  });

  it('快捷栏循环', () => {
    const inv = createInventory();
    expect(cycleSlot(inv, 1)).toBe(1);
    expect(cycleSlot(inv, -1)).toBe(0);
    expect(cycleSlot(inv, -1)).toBe(SLOT_COUNT - 1);
  });

  it('hasItem 判断数量', () => {
    const inv = createInventory();
    addItem(inv, 'battery', 2);
    expect(hasItem(inv, 'battery', 2)).toBe(true);
    expect(hasItem(inv, 'battery', 3)).toBe(false);
  });
});

describe('交互系统', () => {
  function makeInteractable(overrides: Partial<Interactable> = {}): Interactable {
    let done = false;
    return {
      id: 'test',
      x: 5,
      z: 4.5,
      radius: 3,
      label: () => (done ? null : '使用'),
      onInteract: () => {
        done = true;
        return true;
      },
      ...overrides,
    };
  }

  it('够近且朝向正确时能选中', () => {
    const grid = makeGrid();
    const reg = new InteractRegistry();
    reg.add(makeInteractable({ x: 4.5 + 1, z: 4.5 }));

    // yaw = 0 时朝向 +X
    const target = reg.update(grid, 4.5, 4.5, 0, 0.016);
    expect(target).not.toBeNull();
    expect(target!.label).toBe('使用');
  });

  it('背对目标时选不中', () => {
    const grid = makeGrid();
    const reg = new InteractRegistry();
    reg.add(makeInteractable({ x: 4.5 + 1, z: 4.5 }));

    const target = reg.update(grid, 4.5, 4.5, Math.PI, 0.016);
    expect(target).toBeNull();
  });

  it('交互后进入冷却，不会重复触发', () => {
    const grid = makeGrid();
    const reg = new InteractRegistry();
    reg.add(makeInteractable({ x: 4.5 + 1, z: 4.5, cooldown: 0.5 }));

    reg.update(grid, 4.5, 4.5, 0, 0.016);
    expect(reg.trigger()).toBe('使用');

    reg.update(grid, 4.5, 4.5, 0, 0.016);
    expect(reg.trigger()).toBeNull();
  });

  it('中间隔着墙时交互会被遮挡', () => {
    const grid = makeGrid(24);
    const cellAt = (x: number, y: number): boolean => grid.cells[y * grid.w + x] === 1;

    // 找一段「可通行 - 墙 - 可通行」的横向结构
    let found = false;
    for (let y = 0; y < grid.h && !found; y += 1) {
      for (let x = 1; x < grid.w - 1; x += 1) {
        if (cellAt(x - 1, y) && !cellAt(x, y) && cellAt(x + 1, y)) {
          const px = (x - 1 + 0.5) * CELL_SIZE_METERS;
          const pz = (y + 0.5) * CELL_SIZE_METERS;
          const tx = (x + 1 + 0.5) * CELL_SIZE_METERS;
          const tz = pz;

          const reg = new InteractRegistry();
          reg.add(makeInteractable({ x: tx, z: tz, radius: 8 }));

          // 朝向 +X，正对目标，但中间那格是墙
          const target = reg.update(grid, px, pz, 0, 0.016);
          expect(target).toBeNull();
          found = true;
          break;
        }
      }
    }
    expect(found).toBe(true);
  });
});
