import { GAME_CONFIG } from '../config';
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  TorusGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  DoubleSide,
  ShaderMaterial,
  type Material,
} from 'three';
import { CELL_SIZE_METERS } from '../logic/maze';
import type { PropDef, PropKind } from '../logic/level';
import { DOOR_FRAME_HEIGHT, DOOR_FRAME_WIDTH } from './doorway';

/**
 * 关卡物件的 3D 表现。全是基础几何体，状态用少量材质变色表示。
 */

export type PropState = 'idle' | 'active' | 'open';

export interface PropView {
  readonly group: Group;
  setState(state: PropState): void;
  setEffect(value: number): void;
  setCells(count: number): void;
  update(dt: number): void;
  dispose(): void;
}

const METAL = 0x34332f;
const METAL_LIGHT = 0x756d5a;
const LAMP_OFF = 0xe44b34;
const LAMP_ON = 0x63e69a;
const DOOR = 0x3a3126;
const PAPER = 0xb8ac88;

export function createPropView(kind: PropKind, feature?: PropDef['feature'], dynamic = false): PropView {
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
  /** 主线隔离阀专用：青色更亮，和支线截止阀的橙牌拉开距离 */
  const markerObjectiveMat = track(new MeshBasicMaterial({ color: 0x5ce1ff, toneMapped: false }));
  const doorMat = track(new MeshStandardMaterial({ color: feature === 'portal-red' ? 0x792e29 : DOOR, roughness: 0.9, metalness: 0.1 }));
  const paperMat = track(new MeshStandardMaterial({ color: PAPER, roughness: 0.95, metalness: 0 }));

  const group = new Group();
  group.name = `${kind}-objective`;
  let lever: Mesh | null = null;
  let hinge: Group | undefined;
  let plasma: MeshBasicMaterial | undefined;
  let effectModel: Group | undefined;
  let vapor: ShaderMaterial | undefined;
  let action = 0;
  const sockets: MeshBasicMaterial[] = [];
  const rust = track(new MeshStandardMaterial({ color: 0x694430, roughness: 0.95 }));
  function block(w: number, h: number, d: number, x: number, y: number, z: number, mat: Material = trimMat, parent: Group | Mesh = group) {
    const mesh = new Mesh(track(new BoxGeometry(w, h, d)), mat);
    mesh.position.set(x,y,z);
    parent.add(mesh);
    return mesh;
  }

  function cylinder(top: number, bottom: number, h: number, x: number, y: number, z: number, mat: Material = trimMat) {
    const mesh = new Mesh(track(new CylinderGeometry(top, bottom, h, 10)), mat);
    mesh.position.set(x,y,z);
    group.add(mesh);
    return mesh;
  }

  if (feature === 'rollup') {
    group.rotation.y = Math.PI/2;
    effectModel = new Group();
    for (let row = 0; row < 15; row += 1) block(2.92,.155,.096,0,.10+row*.154,0,row%2 ? trimMat : bodyMat,effectModel);
    group.add(effectModel);
    for (const x of [-1.43,1.43]) block(.09,2.82,.19,x,1.41,0,bodyMat);
    block(2.92,.35,.28,0,2.72,0,rust);
  } else if (feature === 'car' || feature === 'alarm-car') {
    const red = track(new MeshStandardMaterial({ color: feature === 'alarm-car' ? 0x543a35 : 0x4a5253, roughness: 0.76, metalness: 0.38 }));
    const glass = track(new MeshStandardMaterial({ color: 0x222b2a, roughness: 0.35, metalness: 0.2 }));
    const lane = track(new MeshStandardMaterial({ color: 0xa79460, roughness: .83 }));
    for (const x of [-1.39,1.39]) block(.055,.007,1.9,x,.007,.82,lane);
    const puddle = track(new MeshStandardMaterial({ color: 0x43494a, roughness: .22, metalness: .44, transparent: true, opacity: .63 }));
    cylinder(.63,.72,.008,-.57,.012,1.16,puddle).scale.set(1.1,1,.44);
    block(2.25, .47, 1.08, 0, .52, .58, red);
    block(1.04, .41, .9, -.16, .93, .59, glass);
    block(1.18, .075, .96, -.16, 1.15, .59, red);
    block(2.26, .12, 1.1, 0, .35, .59, bodyMat);
    for (const x of [-1.14, 1.14]) {
      block(.12, .13, 1.04, x, .4, .59, trimMat);
      block(.014, .09, .23, x * 1.06, .46, .59, paperMat);
    }
    for (const z of [.032, 1.142]) {
      block(.025, .23, .015, -.29, .59, z, bodyMat);
      block(.15, .033, .02, -.17, .69, z, trimMat);
    }
    for (const z of [.18,.99]) block(.035, .12, .19, -1.135, .6, z, paperMat);
    for (const x of [-.73,.75]) for (const z of [.08,1.09]) {
      cylinder(.24,.24,.18,x,.28,z,bodyMat).rotation.x = Math.PI/2;
      cylinder(.12,.12,.19,x,.28,z,trimMat).rotation.x = Math.PI/2;
    }
    hinge = new Group();
    hinge.position.set(.47,.78,.62);
    block(.64,.075,1.02,.31,0,0,red,hinge);
    group.add(hinge);
    plasma = track(new MeshBasicMaterial({ color: 0x7d2a1a }));
    for (const z of [.17,.99]) block(.028,.13,.18,1.13,.58,z,plasma);
    if (feature === 'alarm-car') block(.085,.03,.05,-.43,.76,1.046,lampMat);
  } else if (feature === 'crate') {
    block(.86,.76,.63,0,.38,.04,doorMat);
    for (const y of [.12,.38,.67]) block(.91,.064,.68,0,y,.04,rust);
    block(.88,.07,.64,0,.79,.04,paperMat);
    for (const x of [-.31, .31]) {
      block(.075,.7,.032,x,.39,.377,trimMat);
      for (const y of [.14,.67]) cylinder(.016,.016,.026,x,y,.40,bodyMat).rotation.x = Math.PI/2;
    }
    for (const y of [.24,.49,.59]) block(.69,.009,.006,0,y,.369,bodyMat);
    for (const x of [-.51,.51]) block(.052,1.94,.054,x,.97,-.14,bodyMat);
    for (const y of [.88,1.42,1.93]) block(1.12,.05,.38,0,y,.02,trimMat);
  } else if (feature === 'valve' || feature === 'isolation' || feature === 'pipe') {
    cylinder(.16,.16,1.82,0,1.12,.04,rust);
    for (const y of [.35,1.77]) cylinder(.205,.205,.09,0,y,.04,bodyMat);
    if (feature !== 'pipe') {
      const wheel = new Mesh(track(new TorusGeometry(feature === 'isolation' ? .29 : .20,.037,6,18)), rust);
      wheel.position.set(0,1.18,.26);
      group.add(wheel);
      lever = block(feature === 'isolation' ? .49 : .33,.048,.05,0,1.18,.27,rust);
      const spokeWidth = feature === 'isolation' ? .49 : .33;
      block(.044, spokeWidth, .05, 0, 0, 0, rust, lever);
      cylinder(.07,.07,.085,0,1.18,.29,bodyMat).rotation.x = Math.PI / 2;
      cylinder(.095,.095,.055,-.22,1.52,.165,trimMat).rotation.x = Math.PI / 2;
      cylinder(.069,.069,.009,-.22,1.52,.196,paperMat).rotation.x = Math.PI / 2;
      block(.008,.049,.008,-.22,1.54,.203,bodyMat).rotation.z = 0.61;
      block(.07,.07,.04,.25,1.54,.19,lampMat);
      block(.32,.08,.04,-.01,1.65,.18,paperMat);
      if (feature === 'isolation') {
        // 主线隔离阀：头顶一块会发光的青色标牌，和支线截止阀一眼区分开
        const sign = new Mesh(track(new BoxGeometry(.62,.15,.035)), markerObjectiveMat);
        sign.name = 'objective-marker';
        sign.position.set(0, 1.98, .10);
        group.add(sign);
        // 标牌下沿再压一条暗色底衬，避免和墙同色被吞掉
        const backing = new Mesh(track(new BoxGeometry(.68,.19,.02)), bodyMat);
        backing.position.set(0, 1.98, .08);
        group.add(backing);
      }
    }
  } else if (feature === 'steam') {
    const reach = CELL_SIZE_METERS - GAME_CONFIG.operations.steamWallInset;
    const hazard = track(new MeshStandardMaterial({ color: 0x9a6e38, roughness: 0.86 }));
    const pipeMat = track(new MeshStandardMaterial({ color: 0x534739, roughness: 0.62, metalness: 0.48 }));
    const vent = cylinder(.11, .15, .47, 0, 1.12, .15, pipeMat);
    vent.rotation.x = Math.PI / 2;
    cylinder(.17, .17, .08, 0, 1.12, .34, trimMat).rotation.x = Math.PI / 2;
    cylinder(.097, .097, .016, 0, 1.12, .385, bodyMat).rotation.x = Math.PI / 2;
    block(.24, .11, .027, 0, 1.52, .03, lampMat);
    for (const side of [-1, 1]) block(.046, .009, CELL_SIZE_METERS - 0.03,
      side * GAME_CONFIG.operations.steamLaneHalfWidth, .009, reach - CELL_SIZE_METERS / 2, hazard);
    vapor = track(new ShaderMaterial({
      side: DoubleSide, transparent: true, depthWrite: false,
      uniforms: { strength: { value: 0 }, time: { value: 0 } },
      vertexShader: `
        varying vec2 plumeUV;
        void main() {
          plumeUV = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float strength;
        uniform float time;
        varying vec2 plumeUV;
        void main() {
          float across = abs(plumeUV.y - 0.5) * 2.0;
          float travel = plumeUV.x;
          float flare = mix(0.11, 0.88, pow(travel, 0.7));
          float edge = 1.0 - smoothstep(flare * 0.1, flare, across);
          float billow = sin(26.0 * travel - 15.0 * time + sin(24.0 * plumeUV.y))
            * sin(19.0 * travel - 7.0 * time - 11.0 * plumeUV.y);
          float fade = smoothstep(0.0, 0.06, travel) * (1.0 - smoothstep(0.84, 1.0, travel));
          gl_FragColor = vec4(vec3(0.70, 0.80, 0.83), strength * edge * fade * (0.68 + 0.32 * billow));
        }
      `,
    }));
    effectModel = new Group();
    effectModel.visible = false;
    group.add(effectModel);
    const plume = track(new PlaneGeometry(reach - 0.39, 1.56));
    // Crossing ribbons follow the same lane as the collision volume.
    for (let index = 0; index < GAME_CONFIG.steam.plumeCount; index += 1) {
      const ribbon = new Mesh(plume, vapor);
      ribbon.rotation.set(0, -Math.PI / 2, Math.PI * index / GAME_CONFIG.steam.plumeCount, 'YXZ');
      ribbon.position.set(0, 1.11, (reach + 0.39) / 2);
      effectModel.add(ribbon);
    }
  } else if (feature === 'anomaly') {
    plasma = track(new MeshBasicMaterial({ color: 0xff5745, transparent: true, opacity: 0, depthWrite: false }));
    for (const x of [-.20,.19]) block(.082,.035,.02,x,1.54,.06,plasma);
    for (let n = 0; n < 9; n += 1) block(.046,.035,.02,(n-4)*.053,1.27+(n-4)**2*.011,.06,plasma);
  } else if (kind === 'breaker' || kind === 'mains' || feature === 'light') {
    const isMains = kind === 'mains';
    const w = isMains ? 1.24 : 0.52;
    const h = isMains ? 1.29 : 0.67;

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

    for (const x of [-1,1]) for (const y of [-1,1]) cylinder(.018,.018,.033,x*(w/2-.055),box.position.y+y*(h/2-.043),.157,bodyMat).rotation.x = Math.PI/2;
    for (let i=0;i<5;i+=1) block(.16,.01,.012, -w*.24, box.position.y - h*.34 + i*.027, .154,bodyMat);
    for (const y of [-.18,.17]) block(.07,.13,.05,w*.43,box.position.y+y,.146,rust);
    for (let i=0;i<8;i+=1) {
      const chip=block(.048 + .025*(i%4),.007 + .004*(i%4),.002,(i%4-1.5)*w*.204,box.position.y-h*.34+(i%7)*h*.104,.151,rust);
      chip.rotation.z = Math.sin(i)*.33;
    }
    for (const x of [-w*.31,w*.3]) cylinder(.032,.032,.4,x,.55,.01,bodyMat);
    if (isMains) {
      for (const x of [-.36,0,.36]) {
        block(.27,.38,.055,x,box.position.y+.13,.16,bodyMat);
        const mat=track(new MeshBasicMaterial({ color: 0x67472e }));
        sockets.push(mat);
        block(.18,.24,.039,x,box.position.y+.13,.197,mat);
        block(.095,.028,.035,x,box.position.y+.26,.205,rust);
      }
      // 拉杆
      const leverGeo = track(new BoxGeometry(0.07, 0.34, 0.07));
      lever = new Mesh(leverGeo, trimMat);
      lever.position.set(0, box.position.y - 0.1, 0.2);
      lever.rotation.x = -0.5;
      block(.14,.07,.09,0,.15,.018,bodyMat,lever);
      block(.13,.013,.092,0,.165,.018,trimMat,lever);
      group.add(lever);
      if (feature === 'shutter') {
        effectModel = new Group();
        for (let row = 0; row < 14; row += 1) block(2.5,.12,.078,0,.10+row*.145,0,row%2 ? trimMat : bodyMat,effectModel);
        effectModel.position.set(-2.0,0,.10);
        group.add(effectModel);
      }
    } else lever = block(.065,.22,.08,0,box.position.y-.09,.215,bodyMat);
  } else if (kind === 'exit' || feature === 'portal' || feature === 'portal-red') {
    if (dynamic) block(1.08,2.35,.032,0,1.19,-.058,bodyMat);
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
    for (const y of [-doorHeight * .35, doorHeight * .35]) {
      block(.042,.17,.056,.022,y,.052,trimMat,hinge);
    }
    block(doorWidth * .87,.27,.016,doorWidth / 2,-doorHeight * .34,.071,bodyMat,hinge);
    block(.13,.23,.014,doorWidth - .14,-.05,.072,rust,hinge);

    const lampGeo = track(new BoxGeometry(0.13, 0.13, 0.05));
    const lamp = new Mesh(lampGeo, lampMat);
    lamp.name = 'objective-status';
    lamp.position.set(0, frameH - headerHeight / 2, 0.12);
    group.add(lamp);
  } else if (feature === 'camp') {
    const fabric = track(new MeshStandardMaterial({ color: 0x646b53, roughness: .95 }));
    block(1.8,.12,.78,0,.36,0,trimMat);
    block(1.72,.12,.72,0,.48,0,fabric);
    block(.36,.11,.62,-.61,.57,0,paperMat);
    for (const x of [-.75,.75]) for (const z of [-.3,.3]) block(.06,.36,.06,x,.18,z,bodyMat);
    block(.35,.34,.33,.94,.17,-.64,bodyMat);
    block(.13,.26,.13,.94,.48,-.64,markerMat);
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
    for (let row = 0; row < 5; row += 1) block(.23,.011,.008,doorW * .55,.48 + row * .031,.025,bodyMat,hinge);
    block(.15,.055,.009,doorW * .55,.29,.028,paperMat,hinge);
    block(.08,.025,.01,doorW - .06,-.15,.025,rust,hinge);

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
    for (let line = 0; line < 4; line += 1) block(.13 + line * .01,.004,.007,.05,.061,-.014 + line * .023,bodyMat);
  }

  let state: PropState = 'idle';

  return {
    group,
    setState(next: PropState) {
      state = next;
      if (feature === 'valve' || feature === 'isolation') {
        lampMat.color.setHex(next === 'active' ? LAMP_ON : LAMP_OFF);
        if (lever) lever.rotation.z = next === 'active' ? Math.PI/2 : 0;
      } else if (kind === 'breaker' || kind === 'mains' || feature === 'light') {
        lampMat.color.setHex(state === 'active' ? LAMP_ON : LAMP_OFF);
        if (lever) lever.rotation.x = state === 'active' ? 0.5 : -0.5;
      } else if (kind === 'exit') {
        lampMat.color.setHex(state === 'open' ? LAMP_ON : LAMP_OFF);
      } else if (kind === 'archive') {
        group.visible = state !== 'open';
      }
    },
    setCells(count) {
      sockets.forEach((socket, index) => socket.color.setHex(index < count ? 0x7dd6a2 : 0x67472e));
    },
    setEffect(value) {
      action = value;
      if (vapor && effectModel) {
        effectModel.visible = value >= 0.24;
        vapor.uniforms.strength!.value = GAME_CONFIG.steam.opacity * value;
        lampMat.color.setHex(value >= 0.24 ? 0xff9b38 : 0x613b2c);
      }
      if (plasma) {
        if (feature === 'alarm-car' || feature === 'car') plasma.color.setHex(value > 0 ? 0xffb835 : 0x7d2a1a);
        else plasma.opacity = value;
      }
      if ((feature === 'shutter' || feature === 'rollup') && effectModel) effectModel.position.y = value * 2.45;
    },
    update(dt) {
      if (vapor && action >= 0.24) vapor.uniforms.time!.value += dt;
      if (!hinge) return;
      if (feature === 'car' || feature === 'alarm-car') {
        hinge.rotation.z += ((state === 'open' ? .9 : 0) - hinge.rotation.z) * Math.min(1, dt*9);
        return;
      }
      const target = state === 'open' ? -Math.PI / 2 : 0;
      const difference = target - hinge.rotation.y;
      hinge.rotation.y = Math.abs(difference) < 0.004 ? target : hinge.rotation.y + difference * Math.min(1, dt * 12);
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
