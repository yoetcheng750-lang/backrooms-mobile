import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, PlaneGeometry } from 'three';

/** Merge only our small indexed primitives; keep the instanced ceiling draw calls at three. */
function combine(parts: BufferGeometry[]): BufferGeometry {
  const vertices = parts.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    const p = part.getAttribute('position'), n = part.getAttribute('normal'), t = part.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      const j = offset + i;
      position.set([p.getX(i), p.getY(i), p.getZ(i)], j * 3);
      normal.set([n.getX(i), n.getY(i), n.getZ(i)], j * 3);
      uv.set([t.getX(i), t.getY(i)], j * 2);
    }
    const index = part.getIndex();
    for (let i = 0; i < (index?.count ?? p.count); i++) indices.push(offset + (index?.getX(i) ?? i));
    offset += p.count;
    part.dispose();
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new Float32BufferAttribute(position, 3));
  out.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  out.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  out.setIndex(indices);
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}

/** Low-poly recessed twin-tube fluorescent fitting. All offsets are relative to the fixture center. */
export function createFixtureGeometries() {
  const parts: BufferGeometry[] = [new BoxGeometry(1.65,.035,.65).translate(0,.035,0)];
  for (const z of [-.30,.30]) {
    parts.push(new BoxGeometry(1.65,.10,.045).translate(0,-.022,z));
    parts.push(new BoxGeometry(1.59,.021,.085).translate(0,-.071,z));
  }
  for (const x of [-.80,.80]) parts.push(new BoxGeometry(.05,.10,.56).translate(x,-.022,0));
  for (const x of [-.675,.675]) for (const z of [-.12,.12]) {
    parts.push(new BoxGeometry(.092,.082,.075).translate(x,-.075,z));
  }
  return { housing: combine(parts), reflector: new PlaneGeometry(1.53,.54), tube: new CylinderGeometry(.025,.025,1.27,8).rotateZ(Math.PI/2) };
}
