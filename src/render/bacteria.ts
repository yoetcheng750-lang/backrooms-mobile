import {
  CatmullRomCurve3,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  TubeGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';

/**
 * Bacteria —— 后室经典形态：**一团会走路的黑色纤维**。
 *
 * 参考设定图：
 * - 没有实心躯干，全身由细长的丝状物构成
 * - 头是几块不规则的黑色团块，像烧焦的木头
 * - 四肢是垂下来的细线，末端分叉成爪
 * - 极高、极瘦，比例完全不对
 *
 * 实现：用 TubeGeometry 沿 CatmullRomCurve3 生成 30 余根丝线，
 * 每根 8 段 × 4 径向，总计约 2000 三角面，很轻。
 */

const STRAND_COLOR = 0x040406;
const CLUMP_COLOR = 0x08080b;

interface Strand {
  readonly mesh: Mesh;
  /** 摆动相位 */
  readonly phase: number;
  /** 摆动幅度 */
  readonly amp: number;
}

export interface BacteriaModel {
  readonly group: Group;
  update(dt: number, speed: number, chasing: boolean, grasp?: number): void;
  dispose(): void;
}

/** 生成一条带扰动的丝线 */
function makeStrand(
  from: Vector3,
  to: Vector3,
  seed: number,
  radius: number,
): BufferGeometry {
  const mid = from.clone().add(to).multiplyScalar(0.5);
  // 横向扰动，让线不是笔直的
  const jitter = (n: number): number => {
    const h = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
    return (h - Math.floor(h) - 0.5) * 0.16;
  };

  const p1 = from.clone().lerp(to, 0.28).add(new Vector3(jitter(1), jitter(2), jitter(3)));
  const p2 = mid.clone().add(new Vector3(jitter(4) * 1.6, jitter(5) * 1.6, jitter(6) * 1.6));
  const p3 = from.clone().lerp(to, 0.72).add(new Vector3(jitter(7), jitter(8), jitter(9)));

  const curve = new CatmullRomCurve3([from, p1, p2, p3, to], false, 'catmullrom', 0.4);
  return new TubeGeometry(curve, 8, radius, 4, false);
}

export function createBacteria(): BacteriaModel {
  const disposables: Array<BufferGeometry | Material> = [];
  const track = <T extends BufferGeometry | Material>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const strandMat = track(new MeshBasicMaterial({ color: STRAND_COLOR }));
  const clumpMat = track(new MeshBasicMaterial({ color: CLUMP_COLOR }));

  const root = new Group();
  const core = new Group();
  root.add(core);

  const strands: Strand[] = [];
  const addStrand = (
    from: Vector3,
    to: Vector3,
    seed: number,
    radius: number,
    parent: Group,
  ): void => {
    const geo = track(makeStrand(from, to, seed, radius));
    const mesh = new Mesh(geo, strandMat);
    parent.add(mesh);
    strands.push({ mesh, phase: seed * 1.7, amp: radius * 6 });
  };

  // ---- 头部：几团不规则的黑色块 ----
  const headPivot = new Group();
  headPivot.position.set(0, 2.02, 0);
  core.add(headPivot);

  const clumpSpecs: Array<[number, number, number, number, number]> = [
    [0, 0, 0, 0.2, 0],
    [-0.12, 0.1, 0.04, 0.15, 1.4],
    [0.13, 0.06, -0.03, 0.16, 2.6],
    [0.02, 0.16, 0.08, 0.12, 3.9],
  ];

  for (const [x, y, z, size, rot] of clumpSpecs) {
    const geo = track(new IcosahedronGeometry(size, 0));
    const clump = new Mesh(geo, clumpMat);
    clump.position.set(x, y, z);
    clump.rotation.set(rot, rot * 1.7, rot * 0.6);
    clump.scale.set(1, 1.25, 1.1);
    headPivot.add(clump);
  }

  // ---- 躯干：6 根丝线从颈部垂到腰，没有实心体 ----
  const hipY = 1.06;
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2;
    const rTop = 0.07;
    const rBottom = 0.1;
    addStrand(
      new Vector3(Math.cos(angle) * rTop, 1.86, Math.sin(angle) * rTop),
      new Vector3(Math.cos(angle) * rBottom, hipY, Math.sin(angle) * rBottom),
      i + 1,
      0.018,
      core,
    );
  }

  // 腰部横向的几根，把丝线束起来
  for (let i = 0; i < 3; i += 1) {
    addStrand(
      new Vector3(-0.09, hipY + i * 0.06, 0),
      new Vector3(0.09, hipY + i * 0.06 + 0.02, 0.02),
      20 + i,
      0.014,
      core,
    );
  }

  // ---- 手臂：每侧 4 根，垂到膝盖以下，末端分叉 ----
  const arms: Group[] = [];
  for (const side of [-1, 1] as const) {
    const shoulder = new Group();
    shoulder.position.set(side * 0.14, 1.8, 0);
    core.add(shoulder);
    arms.push(shoulder);

    const elbow = new Vector3(side * 0.20, -0.58, 0.04);
    for (let i = 0; i < 4; i += 1) {
      const offset = (i - 1.5) * 0.035;
      addStrand(
        new Vector3(offset, 0, offset * 0.5),
        elbow.clone().add(new Vector3(offset * 2, 0, offset)),
        side * 10 + i,
        0.015,
        shoulder,
      );
    }

    // 小臂：从肘往下再垂 0.5 米，分叉三根手指
    const wrist = new Vector3(side * 0.22, -1.18, 0.08);
    const fore = new Group();
    fore.position.copy(elbow);
    shoulder.add(fore);

    for (let i = 0; i < 3; i += 1) {
      const spread = (i - 1) * 0.06;
      addStrand(
        new Vector3(spread, 0, 0),
        wrist.clone().sub(elbow).add(new Vector3(spread * 2.4, 0, spread)),
        side * 20 + i,
        0.013,
        fore,
      );
      // 指尖再分一根，做出"爪"的感觉
      addStrand(
        wrist.clone().sub(elbow).add(new Vector3(spread * 2.4, 0, spread)),
        wrist.clone().sub(elbow).add(new Vector3(spread * 3.6, -0.26, spread * 1.6)),
        side * 30 + i,
        0.009,
        fore,
      );
    }
  }

  // ---- 腿：每侧 4 根，膝盖处收束 ----
  const legs: Group[] = [];
  for (const side of [-1, 1] as const) {
    const hip = new Group();
    hip.position.set(side * 0.08, hipY, 0);
    core.add(hip);
    legs.push(hip);

    const knee = new Vector3(side * 0.04, 0.58 - hipY, 0.02);
    for (let i = 0; i < 4; i += 1) {
      const offset = (i - 1.5) * 0.03;
      addStrand(
        new Vector3(offset, 0, offset),
        knee.clone().add(new Vector3(offset * 1.8, 0, offset)),
        side * 40 + i,
        0.016,
        hip,
      );
    }

    const ankle = new Vector3(side * 0.06, 0.04 - hipY, 0.06);
    const shin = new Group();
    shin.position.copy(knee);
    hip.add(shin);

    for (let i = 0; i < 3; i += 1) {
      const spread = (i - 1) * 0.05;
      addStrand(
        new Vector3(spread, 0, 0),
        ankle.clone().sub(knee).add(new Vector3(spread * 2, 0, spread)),
        side * 50 + i,
        0.013,
        shin,
      );
    }
  }

  let phase = 0;

  return {
    group: root,
    update(dt: number, speed: number, chasing: boolean, grasp = 0) {
      const rate = chasing ? 9 : 4.2;
      phase += dt * rate * Math.max(0.3, Math.min(1.6, speed / 3));

      const swing = Math.min(0.85, 0.2 + speed * 0.1);

      // 腿前后摆
      legs.forEach((leg, index) => {
        const dir = index === 0 ? 1 : -1;
        leg.rotation.x = Math.sin(phase * dir) * swing * 0.5;
      });

      // 手臂反相，追逐时张开
      arms.forEach((arm, index) => {
        const dir = index === 0 ? -1 : 1;
        const gait = chasing ? -0.62 + Math.sin(phase * dir) * 0.45 : Math.sin(phase * dir) * swing * 0.8;
        arm.rotation.x = gait * (1 - grasp) - grasp * 1.55;
        arm.rotation.z = chasing ? 0.5 * dir : 0.08 * dir;
      });

      // 整体：左右晃 + 上下起伏 + 追逐时前倾
      core.rotation.z = Math.sin(phase) * (chasing ? 0.025 : 0.06);
      core.position.y = Math.abs(Math.cos(phase)) * 0.03;
      core.rotation.x = chasing ? 0.34 : 0.1;

      // 头部轻点，并让几团黑块缓慢自转，制造"活着"的感觉
      headPivot.rotation.x = Math.sin(phase * 2) * 0.04 - (chasing ? 0.2 : 0.06);
      headPivot.rotation.y = Math.sin(phase * 0.6) * 0.12;

      // 丝线微抖：靠每根 mesh 的整体缩放做出呼吸感（不碰顶点，保持性能）
      for (const strand of strands) {
        const breathe = 1 + Math.sin(phase * 0.8 + strand.phase) * 0.015;
        strand.mesh.scale.set(breathe, 1, breathe);
      }
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
