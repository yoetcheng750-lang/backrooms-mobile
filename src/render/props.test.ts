import { NICHE_HEIGHT, NICHE_WIDTH } from '../logic/hiding';
import { Box3, Group, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createPropView } from './props';
import { createDoorway } from './doorway';

describe('门板与合页', () => {
  for (const [kind, frameFront] of [['locker', 0.26], ['exit', 0.1]] as const) {
    it(`${kind} 从关闭到开启时门板保持在柜体或门框前方`, () => {
      const view = createPropView(kind);
      try {
        const hinge = view.group.children.find((object) => object instanceof Group)!;
        const leaf = hinge.children[0] as Mesh;
        const handle = hinge.children[1] as Mesh;
        const previousHandle = handle.getWorldPosition(new Vector3());
        view.setState('open');
        for (let frame = 0; frame < 90; frame += 1) view.update(1 / 60);
        const openAngle = hinge.rotation.y;
        expect(openAngle).toBeCloseTo(-Math.PI / 2);
        expect(handle.getWorldPosition(new Vector3()).distanceTo(previousHandle)).toBeGreaterThan(0.5);
        for (let step = 0; step <= 12; step += 1) {
          hinge.rotation.y = openAngle * step / 12;
          view.group.updateMatrixWorld(true);
          expect(new Box3().setFromObject(leaf).min.z).toBeGreaterThan(frameFront + 0.005);
        }
        view.setState('idle');
        for (let frame = 0; frame < 90; frame += 1) view.update(1 / 60);
        expect(handle.getWorldPosition(new Vector3()).distanceTo(previousHandle)).toBeLessThan(0.00001);
      } finally {
        view.dispose();
      }
    });
  }
});

it('出口墙体只在门洞内让视线穿过，左右和门楣仍是墙', () => {
  const wall = new Mesh(createDoorway(3), new MeshBasicMaterial());
  const ray = new Raycaster();
  try {
    for (const [x, y, expected] of [[0, 1.45, false], [-1, 1.45, true], [1, 1.45, true], [0, 2.5, true]] as const) {
      ray.set(new Vector3(x, y, 2), new Vector3(0, 0, -1));
      expect(ray.intersectObject(wall).length > 0).toBe(expected);
    }
  } finally {
    wall.geometry.dispose();
    wall.material.dispose();
  }
});


describe('任务物件可见标记', () => {
  it('配电箱和总闸有不依赖环境光的高对比标记', () => {
    for (const kind of ['breaker', 'mains'] as const) {
      const view = createPropView(kind);
      try {
        expect(view.group.name).toBe(`${kind}-objective`);
        const marker = view.group.getObjectByName('objective-marker');
        const status = view.group.getObjectByName('objective-status');
        expect(marker).toBeDefined();
        expect(status).toBeDefined();
        expect(view.group.children.length).toBeGreaterThan(4);
      } finally {
        view.dispose();
      }
    }
  });

  it('出口门有独立的可见任务标记', () => {
    const view = createPropView('exit');
    try {
      expect(view.group.getObjectByName('objective-marker')).toBeDefined();
      expect(view.group.getObjectByName('objective-status')).toBeDefined();
    } finally {
      view.dispose();
    }
  });
});

it('凹室只在门内开孔，侧墙和门楣都遮挡视线', () => {
  const opening = new Mesh(createDoorway(3, NICHE_WIDTH, NICHE_HEIGHT), new MeshBasicMaterial());
  for (const [x, y] of [[-1.25, 0.8], [1.25, 0.8], [0, 1.6]] as const) {
    const ray = new Raycaster(new Vector3(x, y, 1), new Vector3(0, 0, -1));
    expect(ray.intersectObject(opening)).toHaveLength(1);
  }
  const throughEntrance = new Raycaster(new Vector3(0, 0.8, 1), new Vector3(0, 0, -1));
  expect(throughEntrance.intersectObject(opening)).toHaveLength(0);
  opening.material.dispose();
  opening.geometry.dispose();
});
