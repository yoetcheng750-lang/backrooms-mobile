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
import { DOOR_FRAME_HEIGHT, DOOR_FRAME_WIDTH } from './doorway';

/**
 * 关卡物件的 3D 表现。全是基础几何体，状态用少量材质变色表示。
 */

export type PropState = 'idle' | 'active' | 'open';

export interface PropView {
  readonly group: Group;
  setState(state: PropState): void;
  update(dt: number): void;
  dispose(): void;
}

const METAL = 0x34332f;
const METAL_LIGHT = 0x756d5a;
const LAMP_OFF = 0xffb23f;
const LAMP_ON = 0x63e69a;
const DOOR = 0x3a3126;
const PAPER = 0xb8ac88;

export function createPropView(kind: PropKind): PropView {
  const disposables: Array<BufferGeometry | Material> = [];
  const track = <T extends BufferGeometry | Material>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const bodyMat = track(new MeshStandardMaterial({ color: METAL, roughness: 0.82, metalness: 0.2 }));
  const trimMat = track(new MeshStandardMaterial({ color: METAL_LIGHT, roughness: 0.68, metalness: 0.32 }));
  const lampMat = track(new MeshBasicMaterial({ color: LAMP_OFF, toneMapped: false }));
  const markerMat = track(new MeshBasicMaterial({ color: 0xffc15a, toneMapped: false }));
  const markerCoolMat = track(new MeshBasicMaterial({ color: 0x72dbe6, toneMapped: false }));
  const doorMat = track(new MeshStandardMaterial({ color: DOOR, roughness: 0.9, metalness: 0.1 }));
  const paperMat = track(new MeshStandardMaterial({ color: PAPER, roughness: 0.95, metalness: 0 }));

  const group = new Group();
  group.name = `${kind}-objective`;
  let lever: Mesh | null = null;
  let hinge: Group | undefined;

  if (kind === 'breaker' || kind === 'mains') {
    const isMains = kind === 'mains';
    const w = isMains ? 0.9 : 0.6;
    const h = isMains ? 1.1 : 0.8;

    const boxGeo = track(new BoxGeometry(w, h, 0.22));
    const box = new Mesh(boxGeo, bodyMat);
    box.name = `${kind}-housing`;
    box.position.set(0, h / 2 + 0.72, 0.02);
    group.add(box);

    // Keep the backing plate slightly proud of the wall plane to avoid coplanar z-fighting.
    const frameGeo = track(new BoxGeometry(w + 0.09, h + 0.09, 0.05));
    const frame = new Mesh(frameGeo, trimMat);
    frame.position.set(0, box.position.y, -0.07);
    group.add(frame);

    const fascia = new Mesh(track(new BoxGeometry(w - 0.08, h - 0.08, 0.022)), trimMat);
    fascia.position.set(0, box.position.y, 0.137);
    group.add(fascia);
    const plate = new Mesh(track(new BoxGeometry(w * 0.48, 0.055, 0.008)), paperMat);
    plate.position.set(0, box.position.y + h * 0.3, 0.153);
    group.add(plate);

    // High-contrast, self-lit objective badge: readable without adding a PointLight.
    const badge = new Mesh(track(new BoxGeometry(w * 0.68, 0.10, 0.035)), isMains ? markerCoolMat : markerMat);
    badge.name = 'objective-marker';
    badge.position.set(0, box.position.y + h * 0.39, 0.16);
    group.add(badge);
    const lampGeo = track(new BoxGeometry(0.11, 0.11, 0.035));
    const lamp = new Mesh(lampGeo, lampMat);
    lamp.name = 'objective-status';
    lamp.position.set(w * 0.3, box.position.y + h * 0.3, 0.16);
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
    const frameW = DOOR_FRAME_WIDTH;
    const frameH = DOOR_FRAME_HEIGHT;
    const jambWidth = 0.11;
    const headerHeight = 0.16;
    for (const side of [-1, 1]) {
      const jamb = new Mesh(track(new BoxGeometry(jambWidth, frameH, 0.2)), trimMat);
      jamb.position.set(side * (frameW - jambWidth) / 2, frameH / 2, 0);
      group.add(jamb);
    }
    const header = new Mesh(track(new BoxGeometry(frameW - 2 * jambWidth, headerHeight, 0.2)), trimMat);
    header.position.set(0, frameH - headerHeight / 2, 0);
    group.add(header);
    const exitMarker = new Mesh(track(new BoxGeometry(frameW * 0.62, 0.12, 0.035)), markerCoolMat);
    exitMarker.name = 'objective-marker';
    exitMarker.position.set(0, frameH + 0.12, 0.12);
    group.add(exitMarker);

    const doorWidth = frameW - 2 * jambWidth - 0.024;
    const doorHeight = frameH - headerHeight - 0.03;
    hinge = new Group();
    hinge.position.set(-doorWidth / 2, doorHeight / 2 + 0.016, 0.126);
    group.add(hinge);

    const doorPanel = new Mesh(track(new BoxGeometry(doorWidth, doorHeight, 0.065)), doorMat);
    doorPanel.position.set(doorWidth / 2, 0, 0.0325);
    hinge.add(doorPanel);

    const knob = new Mesh(track(new BoxGeometry(0.06, 0.08, 0.08)), trimMat);
    knob.position.set(doorWidth - 0.14, -0.05, 0.095);
    hinge.add(knob);

    const lampGeo = track(new BoxGeometry(0.13, 0.13, 0.05));
    const lamp = new Mesh(lampGeo, lampMat);
    lamp.name = 'objective-status';
    lamp.position.set(0, frameH - headerHeight / 2, 0.12);
    group.add(lamp);
  } else if (kind === 'locker') {
    // 真实结构：中空柜体（5 块板）+ 内部搁板 + 侧挂合页门
    const W = 0.72;
    const H = 1.62;
    const D = 0.52;
    const T = 0.03; // 板厚

    // 背板
    const back = new Mesh(track(new BoxGeometry(W, H, T)), bodyMat);
    back.position.set(0, H / 2, -(D - T) / 2);
    group.add(back);

    // 左右侧板
    for (const side of [-1, 1] as const) {
      const panel = new Mesh(track(new BoxGeometry(T, H, D - T)), bodyMat);
      panel.position.set(side * (W / 2 - T / 2), H / 2, T / 2);
      group.add(panel);
    }

    // 顶板 / 底板
    for (const y of [H - T / 2, T / 2]) {
      const plate = new Mesh(track(new BoxGeometry(W - 2 * T, T, D - T)), trimMat);
      plate.position.set(0, y, T / 2);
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
    const hingeZ = D / 2 + 0.012;
    hinge = new Group();
    hinge.position.set(hingeX, H / 2, hingeZ);
    group.add(hinge);

    const doorW = W - 0.015;
    const doorH = H - 0.03;
    const doorPanel = new Mesh(track(new BoxGeometry(doorW, doorH, 0.022)), trimMat);
    // 门板中心相对合页偏移半个门宽，这样关闭时正好盖住柜口
    doorPanel.position.set(doorW / 2, 0, 0.011);
    hinge.add(doorPanel);

    // 把手：装在门的右侧
    const handle = new Mesh(track(new BoxGeometry(0.035, 0.16, 0.035)), bodyMat);
    handle.position.set(doorW - 0.06, 0, 0.039);
    hinge.add(handle);

    // 门轴上的合页片
    for (const y of [-doorH * 0.3, doorH * 0.3]) {
      const knuckle = new Mesh(track(new BoxGeometry(0.05, 0.06, 0.05)), bodyMat);
      knuckle.position.set(0, y, 0.01);
      hinge.add(knuckle);
    }

  } else {
    // 档案：地上一叠纸 + 一个小夹子
    const stackGeo = track(new BoxGeometry(0.34, 0.05, 0.26));
    const stack = new Mesh(stackGeo, paperMat);
    stack.position.y = 0.027;
    stack.rotation.y = 0.3;
    group.add(stack);

    const topGeo = track(new BoxGeometry(0.36, 0.006, 0.28));
    const top = new Mesh(topGeo, trimMat);
    top.position.set(0.008, 0.056, 0.01);
    top.rotation.y = 0.36;
    group.add(top);
    const clip = new Mesh(track(new BoxGeometry(0.055, 0.009, 0.026)), trimMat);
    clip.position.set(-0.062, 0.063, -0.071);
    group.add(clip);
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
      } else if (kind === 'archive') {
        group.visible = state !== 'open';
      }
    },
    update(dt) {
      if (!hinge) return;
      const target = state === 'open' ? -Math.PI / 2 : 0;
      const difference = target - hinge.rotation.y;
      hinge.rotation.y = Math.abs(difference) < 0.004 ? target : hinge.rotation.y + difference * Math.min(1, dt * 12);
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
