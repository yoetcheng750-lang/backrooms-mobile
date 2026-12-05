import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  type Material,
} from 'three';

/**
 * Hound（猎犬）：四足、弓背、长颈、无眼只有一道裂开的发光的嘴。
 * 全部用基础几何体拼，不加载任何模型文件。
 *
 * 关节层级：
 *   root
 *   ├─ body（躯干，随步态起伏）
 *   │   ├─ neck → head → mouth
 *   │   ├─ tail（3 段）
 *   │   └─ 4 × leg（hipGroup → upper → kneeGroup → lower）
 */

const BODY_COLOR = 0x07070c;
const RIM_COLOR = 0x2a2418;
const MOUTH_COLOR = 0xffeec0;

interface Leg {
  hip: Group;
  upper: Mesh;
  knee: Group;
  lower: Mesh;
  /** 步态相位偏移 */
  phase: number;
}

export interface HoundModel {
  readonly group: Group;
  /** dt 秒；speed 米/秒；chasing 时前倾、步频更快 */
  update(dt: number, speed: number, chasing: boolean): void;
  dispose(): void;
}

export function createHound(): HoundModel {
  const disposables: Array<BufferGeometry | Material> = [];
  const track = <T extends BufferGeometry | Material>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const skin = track(new MeshBasicMaterial({ color: BODY_COLOR }));
  const rim = track(
    new MeshBasicMaterial({ color: RIM_COLOR, transparent: true, opacity: 0.5, side: 1 }),
  );
  const mouthMat = track(new MeshBasicMaterial({ color: MOUTH_COLOR }));

  const root = new Group();
  const body = new Group();
  root.add(body);

  // ---- 躯干：拉长的胶囊，沿 Z 轴放倒 ----
  const torsoGeo = track(new CapsuleGeometry(0.24, 1.15, 4, 8));
  const torso = new Mesh(torsoGeo, skin);
  torso.rotation.x = Math.PI / 2;
  torso.position.set(0, 0.92, 0);
  body.add(torso);

  // 弓背：肩部隆起
  const shoulderGeo = track(new SphereGeometry(0.3, 10, 8));
  const shoulder = new Mesh(shoulderGeo, skin);
  shoulder.scale.set(1, 1.15, 1.1);
  shoulder.position.set(0, 1.02, -0.42);
  body.add(shoulder);

  // 轮廓壳（略微放大，制造黑暗里的边缘微光）
  const shellGeo = track(new CapsuleGeometry(0.27, 1.2, 4, 8));
  const shell = new Mesh(shellGeo, rim);
  shell.rotation.x = Math.PI / 2;
  shell.position.copy(torso.position);
  body.add(shell);

  // ---- 颈与头 ----
  const neckPivot = new Group();
  neckPivot.position.set(0, 1.0, -0.62);
  body.add(neckPivot);

  const neckGeo = track(new CylinderGeometry(0.1, 0.13, 0.62, 8));
  const neck = new Mesh(neckGeo, skin);
  neck.rotation.x = Math.PI / 2.6;
  neck.position.set(0, 0.12, -0.22);
  neckPivot.add(neck);

  const headPivot = new Group();
  headPivot.position.set(0, 0.34, -0.52);
  neckPivot.add(headPivot);

  const headGeo = track(new BoxGeometry(0.28, 0.22, 0.46));
  const head = new Mesh(headGeo, skin);
  headPivot.add(head);

  // 发光的裂口：横向一条细长的缝
  const mouthGeo = track(new BoxGeometry(0.2, 0.035, 0.4));
  const mouth = new Mesh(mouthGeo, mouthMat);
  mouth.position.set(0, -0.02, 0.02);
  headPivot.add(mouth);

  // 上下颚各一颗细牙（很小的方块，暗示是嘴）
  const toothGeo = track(new BoxGeometry(0.025, 0.09, 0.03));
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i += 1) {
      const tooth = new Mesh(toothGeo, mouthMat);
      tooth.position.set(side * (0.06 + i * 0.011), side > 0 ? 0.05 : -0.05, -0.14 + i * 0.11);
      headPivot.add(tooth);
    }
  }

  // ---- 四条腿（两节） ----
  const upperGeo = track(new CylinderGeometry(0.055, 0.045, 0.46, 6));
  const lowerGeo = track(new CylinderGeometry(0.04, 0.028, 0.46, 6));

  const legs: Leg[] = [];
  const legOffsets: Array<[number, number, number]> = [
    [-0.24, 0.86, -0.46], // 左前
    [0.24, 0.86, -0.46], // 右前
    [-0.24, 0.9, 0.48], // 左后
    [0.24, 0.9, 0.48], // 右后
  ];

  legOffsets.forEach((offset, index) => {
    const hip = new Group();
    hip.position.set(offset[0], offset[1], offset[2]);
    body.add(hip);

    const upper = new Mesh(upperGeo, skin);
    upper.position.y = -0.23;
    hip.add(upper);

    const knee = new Group();
    knee.position.y = -0.46;
    hip.add(knee);

    const lower = new Mesh(lowerGeo, skin);
    lower.position.y = -0.23;
    knee.add(lower);

    legs.push({
      hip,
      upper,
      knee,
      lower,
      phase: index % 2 === 0 ? 0 : Math.PI, // 对角步态
    });
  });

  // ---- 尾巴：3 段 ----
  const tailSegments: Mesh[] = [];
  const tailGeo = track(new CylinderGeometry(0.035, 0.05, 0.34, 6));
  let tailParent: Group = body;
  const tailRoot = new Group();
  tailRoot.position.set(0, 0.95, 0.62);
  body.add(tailRoot);
  tailParent = tailRoot;
  for (let i = 0; i < 3; i += 1) {
    const seg = new Mesh(tailGeo, skin);
    seg.rotation.x = Math.PI / 2.4;
    seg.position.set(0, 0.06 - i * 0.02, 0.15);
    tailParent.add(seg);
    tailSegments.push(seg);
    const next = new Group();
    next.position.set(0, seg.position.y, 0.3);
    tailParent.add(next);
    tailParent = next;
  }

  let walkPhase = 0;

  return {
    group: root,
    update(dt: number, speed: number, chasing: boolean) {
      const stride = chasing ? 11 : 7.5;
      walkPhase += dt * stride * Math.max(0.25, Math.min(1.6, speed / 3));

      const swing = Math.min(0.75, 0.18 + speed * 0.09);
      for (const leg of legs) {
        const angle = Math.sin(walkPhase + leg.phase);
        leg.hip.rotation.x = angle * swing;
        leg.knee.rotation.x = Math.max(0, -Math.cos(walkPhase + leg.phase)) * swing * 1.1;
        leg.upper.rotation.x = 0;
        leg.lower.rotation.x = 0;
      }

      // 躯干起伏与前倾
      const bob = Math.sin(walkPhase * 2) * 0.035;
      body.position.y = bob;
      body.rotation.x = chasing ? 0.1 : 0.03;

      // 头随速度点动
      headPivot.rotation.x = Math.sin(walkPhase * 2 + 0.6) * 0.08 + (chasing ? 0.08 : 0);

      // 尾巴摆动
      tailSegments.forEach((seg, index) => {
        seg.rotation.y = Math.sin(walkPhase * 0.7 + index * 0.5) * 0.22;
      });

      // 嘴在追逐时更亮
      const glow = chasing ? 1 : 0.55;
      mouthMat.color.setRGB(glow, glow * 0.93, glow * 0.72);
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
