import { GAME_CONFIG } from '../config';
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Shape,
  ShapeGeometry,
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
 * 关卡物件的 3D 表现。可交互部件独立建模；不改变关卡坐标和任务 ID。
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
  let leverTarget: { axis: 'x' | 'z'; angle: number } | undefined;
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

  // Real beveled edges at near-view silhouettes; front z is always in local room direction.
  function beveled(w: number, h: number, d: number, x: number, y: number, z: number, mat: Material, parent: Group = group, bevel = .008) {
    const shape = new Shape();
    shape.moveTo(-w / 2 + bevel, -h / 2 + bevel);
    shape.lineTo(w / 2 - bevel, -h / 2 + bevel);
    shape.lineTo(w / 2 - bevel, h / 2 - bevel);
    shape.lineTo(-w / 2 + bevel, h / 2 - bevel); shape.closePath();
    const geo = track(new ExtrudeGeometry(shape, { depth: d - 2 * bevel, bevelEnabled: true, bevelSegments: 1,
      bevelSize: bevel, bevelThickness: bevel, steps: 1 }));
    geo.translate(0, 0, -d / 2 + bevel);
    const mesh = new Mesh(geo, mat); mesh.position.set(x, y, z); parent.add(mesh); return mesh;
  }
  // Planar graphic meshes avoid a runtime image fetch and render in node geometry tests as well.
  function pictogram(points: readonly (readonly [number, number])[], parent: Group, mat: Material, z: number) {
    const shape = new Shape();
    points.forEach(([x,y], i) => i === 0 ? shape.moveTo(x,y) : shape.lineTo(x,y)); shape.closePath();
    const mesh = new Mesh(track(new ShapeGeometry(shape)), mat); mesh.position.z = z; parent.add(mesh);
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
    const w = isMains ? 1.24 : .58, h = isMains ? 1.29 : .74;
    const cy = .72 + h / 2;
    const enamel = track(new MeshStandardMaterial({color: 0x62675f, roughness: .73, metalness: .32}));
    const gasket = track(new MeshStandardMaterial({color: 0x252923, roughness: .95}));
    const steel = track(new MeshStandardMaterial({color: 0x92938a, roughness: .53, metalness: .55}));
    // Local wall plane is z=-.125 for normal breaker/mains anchors. All cabinet surfaces
    // lie in front of it, with mounting feet reaching to the plane without intersecting it.
    block(w+.06,h+.06,.028,0,cy,-.103,steel);
    for (const x of [-w*.36,w*.36]) for (const y of [-h*.39,h*.39]) block(.085,.065,.028,x,cy+y,-.075,gasket);
    const box = beveled(w,h,.205,0,cy,.035,enamel);
    box.name = `${kind}-housing`;
    block(w-.036,h-.036,.016,0,cy,.146,gasket);
    beveled(w-.062,h-.06,.038,0,cy,.173,enamel);
    // Recess-like inset rails, vent slots, screw heads and hinge barrels; none are coplanar.
    for (const y of [-h*.43,h*.43]) block(w-.09,.018,.012,0,cy+y,.199,steel);
    for (const x of [-w*.43,w*.43]) for (const y of [-h*.39,h*.39]) {
      cylinder(.012,.012,.009,x,cy+y,.204,steel).rotation.x = Math.PI/2;
      block(.014,.003,.002,x,cy+y,.210,gasket);
    }
    for (const y of [-h*.28,h*.28]) cylinder(.023,.023,.085,-w*.49,cy+y,.178,steel);
    for (let i=0;i<5;i++) block(w*.30,.009,.005,-w*.20,cy-h*.39+i*.022,.201,gasket);
    // Small luminous location strip + separate status LED, not a solid glowing box front.
    const badge = block(w*.55,.043,.008,-w*.085,cy+h*.355,.203,isMains?markerCoolMat:markerMat);
    badge.name = 'objective-marker';
    block(w*.55,.014,.006,-w*.085,cy+h*.29,.205,paperMat);
    const lamp = cylinder(.026,.026,.013,w*.34,cy+h*.35,.207,lampMat);
    lamp.rotation.x = Math.PI/2; lamp.name='objective-status';
    const warning = new Group(); warning.position.set(-w*.28,cy+.018,.205); group.add(warning);
    pictogram([[-.057,-.043],[.057,-.043],[0,.055]], warning, markerMat, 0);
    pictogram([[-.006,.031],[-.025,-.004],[-.002,-.004],[-.012,-.032],[.025,.008],[.004,.008],[.013,.031]],warning,gasket,.001);
    for (const x of [-w*.31,w*.30]) {
      cylinder(.038,.038,.30,x,.57,.008,bodyMat);
      cylinder(.049,.049,.055,x,.735,.008,steel);
      for (const y of [.48,.66]) block(.095,.028,.018,x,y,-.015,steel);
    }
    if (isMains) {
      for (const x of [-.36,0,.36]) {
        beveled(.27,.38,.035,x,cy+.12,.211,gasket);
        const mat=track(new MeshBasicMaterial({color:0x67472e})); sockets.push(mat);
        block(.18,.24,.025,x,cy+.12,.241,mat);
        block(.095,.028,.027,x,cy+.25,.246,steel);
      }
      block(.21,.40,.032,0,cy-.31,.215,gasket);
      lever=block(.07,.30,.06,0,cy-.31,.251,steel);
      block(.15,.065,.075,0,.13,.015,bodyMat,lever);
      if (feature === 'shutter') {
        effectModel=new Group();
        for(let row=0;row<14;row++) block(2.5,.12,.078,0,.10+row*.145,0,row%2?trimMat:bodyMat,effectModel);
        effectModel.position.set(-2,0,.10); group.add(effectModel);
      }
    } else {
      beveled(.20,.31,.032,w*.13,cy-.08,.215,gasket);
      lever=block(.072,.16,.055,w*.13,cy-.08,.255,steel);
      block(.13,.05,.055,0,.055,.022,bodyMat,lever);
    }
    if (lever) lever.rotation.x=-.5;
  } else if (kind === 'exit' || feature === 'portal' || feature === 'portal-red') {
    const isExit = kind === 'exit';
    const isRed = feature === 'portal-red';
    const frameW = DOOR_FRAME_WIDTH, frameH = DOOR_FRAME_HEIGHT;
    const jambWidth = .11, headerHeight = .16;
    const frameMat = track(new MeshStandardMaterial({color: isRed ? 0x59413b : 0x73766a, roughness:.72, metalness:.28}));
    const leafMat = track(new MeshStandardMaterial({color: isExit ? 0x47594d : isRed ? 0x6e2927 : 0x726b55, roughness:.76, metalness:isExit?.35:.18}));
    const hardware = track(new MeshStandardMaterial({color:0xa09d8e,roughness:.48,metalness:.55}));
    const seal = track(new MeshStandardMaterial({color:0x1b211d,roughness:.95}));
    if (dynamic) {
      // Teleport doors have a dark recessed backing, rather than a visibly thin floating plate.
      block(frameW-.18,frameH-.12,.045,0,(frameH-.12)/2,-.072,seal);
    }
    for (const side of [-1,1]) {
      beveled(jambWidth,frameH,.20,side*(frameW-jambWidth)/2,frameH/2,0,frameMat);
      block(.038,frameH-.04,.028,side*(frameW/2-.115),frameH/2,.105,seal);
      for (const y of [.16,1.1,2.04]) {
        cylinder(.014,.014,.009,side*(frameW/2-.044),y,.11,hardware).rotation.x=Math.PI/2;
      }
    }
    beveled(frameW-2*jambWidth,headerHeight,.20,0,frameH-headerHeight/2,0,frameMat);
    block(frameW-.05,.024,.20,0,.012,0,hardware);
    const doorWidth = frameW-2*jambWidth-.024, doorHeight = frameH-headerHeight-.03;
    hinge = new Group(); hinge.name='door-hinge'; hinge.position.set(-doorWidth/2,doorHeight/2+.025,.126); group.add(hinge);
    const panel=beveled(doorWidth,doorHeight,.065,doorWidth/2,0,.0325,leafMat,hinge); panel.name='door-leaf';
    // Keep handle second child for geometry regression; all hardware travels with the hinge.
    const handle=block(.045,.10,.095,doorWidth-.14,-.055,.108,hardware,hinge); handle.name='door-handle';
    for (const y of [-doorHeight*.35,doorHeight*.35]) block(.038,.15,.043,.022,y,.075,hardware,hinge);
    for (const side of [-1,1]) block(.018,doorHeight-.05,.01,doorWidth/2+side*(doorWidth/2-.025),0,.072,seal,hinge);
    if (isExit) {
      // Press bar, kick plate, closer and an actual illuminated running-person exit pictogram.
      block(doorWidth*.79,.075,.048,doorWidth/2,-.055,.110,hardware,hinge).name = 'exit-push-bar';
      for(const x of [.17,doorWidth-.17]) block(.11,.14,.045,x,-.055,.082,seal,hinge);
      block(doorWidth*.91,.25,.014,doorWidth/2,-doorHeight*.39,.075,hardware,hinge);
      block(.28,.063,.07,.22,doorHeight*.43,.10,hardware,hinge);
      const signGroup=new Group(); signGroup.name='objective-marker'; signGroup.position.set(0,frameH+.15,.095); group.add(signGroup);
      const green=track(new MeshBasicMaterial({color:0x087e45,toneMapped:false}));
      const white=track(new MeshBasicMaterial({color:0xe9ffe6,toneMapped:false}));
      beveled(.95,.25,.065,0,0,0,frameMat,signGroup);
      block(.90,.21,.012,0,0,.037,green,signGroup);
      // White door outline, running figure and directional arrow. A game-art interpretation.
      block(.085,.155,.003,.20,0,.045,white,signGroup);
      block(.055,.122,.004,.20,-.006,.047,green,signGroup);
      const head=new Mesh(track(new CylinderGeometry(.023,.023,.003,12)),white); head.rotation.x=Math.PI/2; head.position.set(-.08,.064,.048); signGroup.add(head);
      pictogram([[-.09,.034],[-.035,.015],[.016,-.027],[.064,-.025],[.064,-.049],[.003,-.052],[-.045,-.02],[-.07,-.06],[-.135,-.086],[-.146,-.066],[-.10,-.035],[-.093,.008],[-.142,-.012],[-.156,.011]],signGroup,white,.049);
      pictogram([[-.36,.015],[-.29,.015],[-.29,.055],[-.21,0],[-.29,-.055],[-.29,-.015],[-.36,-.015]],signGroup,white,.049);
    } else if (isRed) {
      // Unmarked anomalous red door: raised panels and old brass pull, no evacuation sign.
      for (const y of [-.53,.43]) {
        beveled(doorWidth*.77,.72,.024,doorWidth/2,y,.075,seal,hinge);
        beveled(doorWidth*.69,.64,.027,doorWidth/2,y,.088,leafMat,hinge).name = 'red-raised-panel';
      }
      block(.12,.22,.016,doorWidth-.14,-.05,.111,hardware,hinge);
    } else {
      // Shelter utility door: neutral paint, small wired-glass window and ventilation louvers.
      const glass=track(new MeshStandardMaterial({color:0x344c49,roughness:.38,metalness:.25}));
      beveled(.40,.31,.032,doorWidth/2,.56,.081,seal,hinge);
      block(.33,.24,.012,doorWidth/2,.56,.103,glass,hinge).name = 'shelter-wired-glass';
      for (let i=-2;i<=2;i++) block(.004,.235,.003,doorWidth/2+i*.052,.56,.111,hardware,hinge);
      for (let i=-1;i<=1;i++) block(.325,.004,.003,doorWidth/2,.56+i*.075,.112,hardware,hinge);
      block(.55,.24,.015,doorWidth/2,-.64,.077,seal,hinge);
      for(let row=0;row<6;row++) block(.49,.015,.018,doorWidth/2,-.73+row*.035,.091,hardware,hinge);
      block(.16,.045,.01,doorWidth/2,.31,.078,paperMat,hinge);
    }
    const lamp=block(.085,.055,.018,0,frameH-headerHeight/2,.116,lampMat);
    lamp.name='objective-status';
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
        if (lever) leverTarget = { axis: 'z', angle: next === 'active' ? Math.PI/2 : 0 };
      } else if (kind === 'breaker' || kind === 'mains' || feature === 'light') {
        lampMat.color.setHex(state === 'active' ? LAMP_ON : LAMP_OFF);
        if (lever) leverTarget = { axis: 'x', angle: state === 'active' ? 0.5 : -0.5 };
      } else if (kind === 'exit' || feature === 'portal' || feature === 'portal-red') {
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
      if (!Number.isFinite(dt) || dt <= 0) return;
      if (lever && leverTarget) {
        const axis=leverTarget.axis, difference=leverTarget.angle-lever.rotation[axis];
        lever.rotation[axis]=Math.abs(difference)<.002?leverTarget.angle:lever.rotation[axis]+difference*(1-Math.exp(-12*dt));
      }
      if (!hinge) return;
      if (feature === 'car' || feature === 'alarm-car') {
        hinge.rotation.z += ((state === 'open' ? .9 : 0) - hinge.rotation.z) * (1-Math.exp(-9*dt));
        return;
      }
      const target = state === 'open' ? -Math.PI / 2 : 0;
      const difference = target - hinge.rotation.y;
      hinge.rotation.y = Math.abs(difference) < 0.004 ? target : hinge.rotation.y + difference * (1-Math.exp(-12*dt));
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
