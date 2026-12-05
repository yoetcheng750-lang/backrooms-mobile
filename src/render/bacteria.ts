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
 * Bacteria —— Level 0 里那种瘦长人形实体。
 *
 * 特征（参考《逃离后室》里那只）：
 * - 两米多高、极度瘦长，比例不对
 * - 没有脸，头是一个光滑的椭球
 * - 手臂过长，垂到膝盖以下
 * - 走路时身体左右晃、手臂大幅摆动
 * - 追人时整个身体前倾，手臂张开
 */

const SKIN_COLOR = 0x1b1b22;
const RIM_COLOR = 0x463c2a;

interface Limb {
  root: Group;
  upper: Mesh;
  joint: Group;
  lower: Mesh;
  phase: number;
}

export interface BacteriaModel {
  readonly group: Group;
  update(dt: number, speed: number, chasing: boolean): void;
  dispose(): void;
}

export function createBacteria(): BacteriaModel {
  const disposables: Array<BufferGeometry | Material> = [];
  const track = <T extends BufferGeometry | Material>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const skin = track(new MeshBasicMaterial({ color: SKIN_COLOR }));
  const rim = track(
    new MeshBasicMaterial({ color: RIM_COLOR, transparent: true, opacity: 0.55, side: 1 }),
  );

  const root = new Group();
  const hips = new Group();
  hips.position.y = 1.02;
  root.add(hips);

  // ---- 躯干：极细的胶囊，略微驼背 ----
  const torsoGeo = track(new CapsuleGeometry(0.155, 0.66, 4, 8));
  const torso = new Mesh(torsoGeo, skin);
  torso.position.y = 0.44;
  hips.add(torso);

  const shellGeo = track(new CapsuleGeometry(0.19, 0.72, 4, 8));
  const shell = new Mesh(shellGeo, rim);
  shell.position.copy(torso.position);
  hips.add(shell);

  // 骨盆
  const pelvisGeo = track(new SphereGeometry(0.19, 8, 6));
  const pelvis = new Mesh(pelvisGeo, skin);
  pelvis.scale.set(1.1, 0.7, 0.9);
  hips.add(pelvis);

  // ---- 头：光滑椭球，没有五官 ----
  const headPivot = new Group();
  headPivot.position.set(0, 0.88, 0);
  hips.add(headPivot);

  const neckGeo = track(new CylinderGeometry(0.06, 0.075, 0.1, 6));
  const neck = new Mesh(neckGeo, skin);
  neck.position.y = 0.02;
  headPivot.add(neck);

  // 头：明显偏大的光滑椭球（设定图里最关键的特征）
  const headGeo = track(new SphereGeometry(0.255, 14, 12));
  const head = new Mesh(headGeo, skin);
  head.scale.set(0.82, 1.18, 0.86);
  head.position.set(0, 0.28, -0.02);
  headPivot.add(head);

  const headShellGeo = track(new SphereGeometry(0.278, 14, 12));
  const headShell = new Mesh(headShellGeo, rim);
  headShell.scale.set(0.82, 1.18, 0.86);
  headShell.position.copy(head.position);
  headPivot.add(headShell);

  // ---- 手臂：两节，长到膝盖以下 ----
  const upperArmGeo = track(new CylinderGeometry(0.05, 0.04, 0.7, 6));
  const foreArmGeo = track(new CylinderGeometry(0.038, 0.026, 0.78, 6));
  const fingerGeo = track(new CylinderGeometry(0.011, 0.007, 0.26, 5));

  const arms: Limb[] = [];
  for (const side of [-1, 1] as const) {
    const shoulder = new Group();
    shoulder.position.set(side * 0.2, 0.72, 0);
    hips.add(shoulder);

    const upper = new Mesh(upperArmGeo, skin);
    upper.position.y = -0.34;
    shoulder.add(upper);

    const elbow = new Group();
    elbow.position.y = -0.7;
    shoulder.add(elbow);

    const lower = new Mesh(foreArmGeo, skin);
    lower.position.y = -0.38;
    elbow.add(lower);

    // 三根垂下来的细长手指
    for (let f = -1; f <= 1; f += 1) {
      const finger = new Mesh(fingerGeo, skin);
      finger.position.set(f * 0.026, -0.9, 0.02);
      finger.rotation.z = f * 0.12;
      elbow.add(finger);
    }

    arms.push({ root: shoulder, upper, joint: elbow, lower, phase: side > 0 ? Math.PI : 0 });
  }

  // ---- 腿：两节，细长 ----
  const thighGeo = track(new CylinderGeometry(0.075, 0.055, 0.54, 6));
  const shinGeo = track(new CylinderGeometry(0.05, 0.035, 0.52, 6));
  const footGeo = track(new BoxGeometry(0.1, 0.06, 0.22));

  const legs: Limb[] = [];
  for (const side of [-1, 1] as const) {
    const hip = new Group();
    hip.position.set(side * 0.12, 0, 0);
    hips.add(hip);

    const upper = new Mesh(thighGeo, skin);
    upper.position.y = -0.26;
    hip.add(upper);

    const knee = new Group();
    knee.position.y = -0.54;
    hip.add(knee);

    const lower = new Mesh(shinGeo, skin);
    lower.position.y = -0.26;
    knee.add(lower);

    const foot = new Mesh(footGeo, skin);
    foot.position.set(0, -0.54, 0.06);
    knee.add(foot);

    legs.push({ root: hip, upper, joint: knee, lower, phase: side > 0 ? Math.PI : 0 });
  }

  let phase = 0;

  return {
    group: root,
    update(dt: number, speed: number, chasing: boolean) {
      const rate = chasing ? 10.5 : 5.5;
      phase += dt * rate * Math.max(0.3, Math.min(1.5, speed / 3));

      const swing = Math.min(0.95, 0.25 + speed * 0.12);

      // 腿交替
      for (const leg of legs) {
        const s = Math.sin(phase + leg.phase);
        leg.root.rotation.x = s * swing * 0.55;
        leg.joint.rotation.x = Math.max(0, Math.cos(phase + leg.phase)) * swing * 0.9;
      }

      // 手臂反相，摆动更大
      for (const arm of arms) {
        const s = Math.sin(phase + arm.phase);
        arm.root.rotation.x = chasing ? -0.9 + s * 0.25 : s * swing * 0.9;
        arm.root.rotation.z = chasing ? 0.55 : 0.12;
        arm.joint.rotation.x = chasing ? 0.3 : Math.max(0, -s) * 0.7;
      }

      // 躯干：左右晃 + 上下起伏；追逐时前倾
      const sway = Math.sin(phase) * (chasing ? 0.03 : 0.08);
      hips.rotation.z = sway;
      hips.position.y = 1.02 + Math.abs(Math.cos(phase)) * 0.035;
      torso.rotation.x = chasing ? 0.42 : 0.12;

      // 头随步态轻点
      headPivot.rotation.x = Math.sin(phase * 2) * 0.05 - (chasing ? 0.22 : 0.08);
      headPivot.rotation.z = -sway * 0.6;
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
