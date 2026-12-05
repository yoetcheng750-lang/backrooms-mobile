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

    const boxGeo = track(new BoxGeometry(w, h, 0.26));
    const box = new Mesh(boxGeo, bodyMat);
    box.position.y = h / 2 + 0.55;
    group.add(box);

    const frameGeo = track(new BoxGeometry(w + 0.08, h + 0.08, 0.18));
    const frame = new Mesh(frameGeo, trimMat);
    frame.position.y = box.position.y;
    frame.position.z = -0.04;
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

    const panelGeo = track(new BoxGeometry(1.3, 2.1, 0.1));
    doorPanel = new Mesh(panelGeo, doorMat);
    doorPanel.position.set(0, 1.1, 0.13);
    group.add(doorPanel);

    const knobGeo = track(new BoxGeometry(0.06, 0.06, 0.12));
    const knob = new Mesh(knobGeo, trimMat);
    knob.position.set(0.5, 1.05, 0.22);
    group.add(knob);

    const lampGeo = track(new BoxGeometry(0.1, 0.1, 0.04));
    const lamp = new Mesh(lampGeo, lampMat);
    lamp.position.set(0, 2.05, 0.16);
    group.add(lamp);
  } else if (kind === 'locker') {
    const bodyGeo = track(new BoxGeometry(0.7, 1.5, 0.5));
    const body = new Mesh(bodyGeo, bodyMat);
    body.position.y = 0.75;
    group.add(body);

    const doorGeo = track(new BoxGeometry(0.66, 1.4, 0.06));
    doorPanel = new Mesh(doorGeo, trimMat);
    doorPanel.position.set(0, 0.75, 0.27);
    group.add(doorPanel);

    const handleGeo = track(new BoxGeometry(0.05, 0.16, 0.05));
    const handle = new Mesh(handleGeo, bodyMat);
    handle.position.set(0.25, 0.75, 0.31);
    group.add(handle);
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
        if (doorPanel) {
          doorPanel.rotation.y = state === 'open' ? -1.2 : 0;
          doorPanel.position.z = state === 'open' ? 0.5 : 0.13;
        }
      } else if (kind === 'locker') {
        if (doorPanel) {
          doorPanel.rotation.y = state === 'open' ? -1.4 : 0;
          doorPanel.position.x = state === 'open' ? -0.3 : 0;
        }
      } else if (kind === 'archive') {
        group.visible = state !== 'open';
      }
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
