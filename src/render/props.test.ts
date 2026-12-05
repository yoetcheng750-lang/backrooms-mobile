import { Box3, Group, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createPropView } from './props';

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
        const openAngle = hinge.rotation.y;
        expect(openAngle).toBeCloseTo(-Math.PI / 2);
        expect(handle.getWorldPosition(new Vector3()).distanceTo(previousHandle)).toBeGreaterThan(0.5);
        for (let step = 0; step <= 12; step += 1) {
          hinge.rotation.y = openAngle * step / 12;
          view.group.updateMatrixWorld(true);
          expect(new Box3().setFromObject(leaf).min.z).toBeGreaterThan(frameFront + 0.005);
        }
        view.setState('idle');
        expect(handle.getWorldPosition(new Vector3()).distanceTo(previousHandle)).toBeLessThan(0.00001);
      } finally {
        view.dispose();
      }
    });
  }
});
