import {
  BoxGeometry,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Material,
} from 'three';
import type { PropKind } from '../logic/level';

/**
 * 关卡物件的 3D 表现。全是基础几何体，状态用少量材质变色表示。
 */

export type PropState = 'idle' | 'active' | 'open';

export interface PropView {
  readonly group: Group;
  setState(state: PropState): void;
  dispose(): void;
}

const METAL = 0x2a2a2c;
const METAL_LIGHT = 0x4a4a48;
const LAMP_OFF = 0x6a1a12;
const LAMP_ON = 0x4ade80;
const DOOR = 0x3a3126;
const PAPER = 0xb8ac88;

export function createPropView(kind: PropKind): PropView {
  const disposables: Array<BufferGeometry | Material> = [];
  const track = <T extends BufferGeometry | Material>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const bodyMat = track(new MeshStandardMaterial({ color: METAL, roughness: 0.75, metalness: 0.35 }));
  const trimMat = track(new MeshStandardMaterial({ color: METAL_LIGHT, roughness: 0.6, metalness: 0.5 }));
  const lampMat = track(new MeshBasicMaterial({ color: LAMP_OFF }));
  const doorMat = track(new MeshStandardMaterial({ color: DOOR, roughness: 0.9, metalness: 0.1 }));
  const paperMat = track(new MeshStandardMaterial({ color: PAPER, roughness: 0.95, metalness: 0 }));

  const group = new Group();
  let lever: Mesh | null = null;
  let doorPanel: Mesh | null = null;

  if (kind === 'breaker' || kind === 'mains') {
    const isMains = kind === 'mains';
    const w = isMains ? 0.9 : 0.6;
    const h = isMains ? 1.1 : 0.8;

    const boxGeo = track(new BoxGeometry(w, h, 0.22));
    const box = new Mesh(boxGeo, bodyMat);
    box.position.set(0, h / 2 + 0.72, 0.02);
    group.add(box);

    // 背板贴墙，避免箱子悬空
    const frameGeo = track(new BoxGeometry(w + 0.09, h + 0.09, 0.05));
    const frame = new Mesh(frameGeo, trimMat);
    frame.position.set(0, box.position.y, -0.1);
    group.add(frame);

    // 指示灯
    const lampGeo = track(new BoxGeometry(0.08, 0.08, 0.03));
    const lamp = new Mesh(lampGeo, lampMat);
    lamp.position.set(w * 0.3, box.position.y + h * 0.3, 0.14);
    group.add(lamp);

    if (isMains) {
      // 拉杆
      const leverGeo = track(new BoxGeometry(0.07, 0.34, 0.07));
      lever = new Mesh(leverGeo, trimMat);
      lever.position.set(0, box.position.y - 0.1, 0.2);
      lever.rotation.x = -0.5;
      group.add(lever);
    }
  } else if (kind === 'exit') {
    const frameGeo = track(new BoxGeometry(1.5, 2.3, 0.2));
    const frame = new Mesh(frameGeo, trimMat);
    frame.position.y = 1.15;
    group.add(frame);

    // 门板挂在合页上，绕左侧边缘旋转
    const hinge = new Group();
    hinge.position.set(-0.65, 1.1, 0.13);
    group.add(hinge);

    const panelGeo = track(new BoxGeometry(1.3, 2.1, 0.08));
    doorPanel = new Mesh(panelGeo, doorMat);
    doorPanel.position.set(0.65, 0, 0);
    hinge.add(doorPanel);

    group.userData.hinge = hinge;

    const knobGeo = track(new BoxGeometry(0.06, 0.06, 0.12));
    const knob = new Mesh(knobGeo, trimMat);
    knob.position.set(0.5, 1.05, 0.22);
    group.add(knob);

    const lampGeo = track(new BoxGeometry(0.1, 0.1, 0.04));
    const lamp = new Mesh(lampGeo, lampMat);
    lamp.position.set(0, 2.05, 0.16);
    group.add(lamp);
  } else if (kind === 'locker') {
    // 真实结构：中空柜体（5 块板）+ 内部搁板 + 侧挂合页门
    const W = 0.72;
    const H = 1.62;
    const D = 0.52;
    const T = 0.03; // 板厚

    // 背板
    const back = new Mesh(track(new BoxGeometry(W, H, T)), bodyMat);
    back.position.set(0, H / 2, -D / 2);
    group.add(back);

    // 左右侧板
    for (const side of [-1, 1] as const) {
      const panel = new Mesh(track(new BoxGeometry(T, H, D)), bodyMat);
      panel.position.set(side * (W / 2 - T / 2), H / 2, 0);
      group.add(panel);
    }

    // 顶板 / 底板
    for (const y of [H - T / 2, T / 2]) {
      const plate = new Mesh(track(new BoxGeometry(W, T, D)), trimMat);
      plate.position.set(0, y, 0);
      group.add(plate);
    }

    // 内部搁板（中空，能看见）
    for (const y of [H * 0.62, H * 0.3]) {
      const shelf = new Mesh(track(new BoxGeometry(W - T * 2, T * 0.7, D - T)), trimMat);
      shelf.position.set(0, y, 0);
      group.add(shelf);
    }

    // 合页：位于左侧前缘，门板绕它旋转
    const hingeX = -W / 2;
    const hingeZ = D / 2;
    const hinge = new Group();
    hinge.position.set(hingeX, H / 2, hingeZ);
    group.add(hinge);

    const doorW = W - 0.015;
    const doorH = H - 0.03;
    doorPanel = new Mesh(track(new BoxGeometry(doorW, doorH, 0.022)), trimMat);
    // 门板中心相对合页偏移半个门宽，这样关闭时正好盖住柜口
    doorPanel.position.set(doorW / 2, 0, 0.011);
    hinge.add(doorPanel);

    // 把手：装在门的右侧
    const handle = new Mesh(track(new BoxGeometry(0.035, 0.16, 0.035)), bodyMat);
    handle.position.set(doorW - 0.06, 0, 0.03);
    hinge.add(handle);

    // 门轴上的合页片
    for (const y of [-doorH * 0.3, doorH * 0.3]) {
      const knuckle = new Mesh(track(new BoxGeometry(0.05, 0.06, 0.05)), bodyMat);
      knuckle.position.set(0, y, 0.01);
      hinge.add(knuckle);
    }

    // 记录合页，状态切换时改它的 rotation.y
    group.userData.hinge = hinge;
  } else {
    // 档案：地上一叠纸 + 一个小夹子
    const stackGeo = track(new BoxGeometry(0.34, 0.05, 0.26));
    const stack = new Mesh(stackGeo, paperMat);
    stack.position.y = 0.04;
    stack.rotation.y = 0.3;
    group.add(stack);

    const topGeo = track(new BoxGeometry(0.36, 0.006, 0.28));
    const top = new Mesh(topGeo, trimMat);
    top.position.set(0.01, 0.075, 0.01);
    top.rotation.y = 0.36;
    group.add(top);
  }

  let state: PropState = 'idle';

  return {
    group,
    setState(next: PropState) {
      state = next;
      if (kind === 'breaker' || kind === 'mains') {
        lampMat.color.setHex(state === 'active' ? LAMP_ON : LAMP_OFF);
        if (lever) lever.rotation.x = state === 'active' ? 0.5 : -0.5;
      } else if (kind === 'exit') {
        lampMat.color.setHex(state === 'open' ? LAMP_ON : LAMP_OFF);
        const hinge = group.userData.hinge as Group | undefined;
        if (hinge) hinge.rotation.y = state === 'open' ? -1.5 : 0;
      } else if (kind === 'locker') {
        // 绕合页旋转，限制在 100°，不会穿进柜体或墙里
        const hinge = group.userData.hinge as Group | undefined;
        if (hinge) hinge.rotation.y = state === 'open' ? -1.75 : 0;
      } else if (kind === 'archive') {
        group.visible = state !== 'open';
      }
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
