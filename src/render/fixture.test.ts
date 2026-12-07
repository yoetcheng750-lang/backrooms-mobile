import { expect, it } from 'vitest';
import { Box3, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { createFixtureGeometries } from './fixture';
import { createPropView } from './props';

it('cabinet stays in front of the wall and its status indicator remains independent', () => {
  for (const kind of ['breaker','mains'] as const) {
    const view = createPropView(kind);
    try {
      const bounds = new Box3().setFromObject(view.group);
      expect(bounds.min.z).toBeGreaterThan(-.119);
      expect(bounds.min.y).toBeGreaterThan(0);
      const lamp=view.group.getObjectByName('objective-status') as Mesh;
      expect(lamp).toBeDefined();
      const mat=lamp.material as MeshBasicMaterial;
      const off=mat.color.getHex(); view.setState('active'); view.update(.1);
      expect(mat.color.getHex()).not.toBe(off);
      expect(view.group.getObjectByName('objective-marker')).toBeDefined();
    } finally { view.dispose(); }
  }
});
it('three doors use different geometry and only true exits carry the emergency pictogram', () => {
  const exit = createPropView('exit',undefined,true);
  const shelter = createPropView('locker','portal',true);
  const anomaly = createPropView('locker','portal-red',true);
  try {
    expect(exit.group.getObjectByName('objective-marker')).toBeDefined();
    expect(shelter.group.getObjectByName('objective-marker')).toBeUndefined();
    expect(anomaly.group.getObjectByName('objective-marker')).toBeUndefined();
    const hinges=[exit,shelter,anomaly].map(v=>v.group.getObjectByName('door-hinge')!);
    expect(hinges.every(h=>!!h)).toBe(true);
    expect(exit.group.getObjectByName('exit-push-bar')).toBeDefined();
    expect(shelter.group.getObjectByName('shelter-wired-glass')).toBeDefined();
    expect(anomaly.group.getObjectByName('red-raised-panel')).toBeDefined();
    for(const view of [exit,shelter,anomaly]) {
      const hinge=view.group.getObjectByName('door-hinge')!;
      const leaf=view.group.getObjectByName('door-leaf')!;
      const start=leaf.getWorldPosition(new Vector3());
      view.setState('open'); for(let i=0;i<120;i++)view.update(1/60);
      expect(hinge.rotation.y).toBeCloseTo(-Math.PI/2);
      expect(leaf.getWorldPosition(new Vector3()).distanceTo(start)).toBeGreaterThan(.6);
      view.setState('idle'); for(let i=0;i<120;i++)view.update(1/60);
      expect(hinge.rotation.y).toBe(0);
    }
  } finally { exit.dispose(); shelter.dispose(); anomaly.dispose(); }
});
it('merged light housing and round tubes have bounded geometry with valid indices and normals', () => {
  const fixture=createFixtureGeometries();
  try {
    const housing=fixture.housing;
    const vertexCount=housing.getAttribute('position').count;
    expect(vertexCount).toBeLessThan(400);
    expect(housing.getAttribute('normal').count).toBe(vertexCount);
    expect(housing.getAttribute('uv').count).toBe(vertexCount);
    expect(Array.from(housing.getIndex()!.array).every(i=>i>=0&&i<vertexCount)).toBe(true);
    expect(housing.boundingBox!.max.y).toBeLessThan(.06);
    fixture.tube.computeBoundingBox();
    expect(fixture.tube.boundingBox!.max.x).toBeCloseTo(.635);
  } finally { Object.values(fixture).forEach(g=>g.dispose()); }
});

it('portal status lamp follows temporary open state and returns to idle', () => {
  for (const feature of ['portal', 'portal-red'] as const) {
    const view = createPropView('locker', feature, true);
    try {
      const material = (view.group.getObjectByName('objective-status') as Mesh).material as MeshBasicMaterial;
      const idle = material.color.getHex(); view.setState('open');
      expect(material.color.getHex()).not.toBe(idle);
      view.setState('idle'); expect(material.color.getHex()).toBe(idle);
    } finally { view.dispose(); }
  }
});
