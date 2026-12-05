import {
  ACESFilmicToneMapping,
  Fog,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  AmbientLight,
} from 'three';
import { makeWallTexture, makeCarpetTexture, makeCeilingTexture } from './textures';
import { createPostFX } from './post';
import { createRenderDevice } from './device';
import { renderSize } from './quality';

/**
 * 主菜单背景：对着一面发黄的旧墙，镜头有轻微手持感地缓慢漂移。
 * 参考《逃离后室》主菜单那种"静止但不安"的镜头语言。
 */
export interface MenuScene {
  render(dt: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function createMenuScene(canvas: HTMLCanvasElement): MenuScene {
  const context = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
  });
  if (!context) {
    throw new Error('主菜单需要 WebGL 2');
  }

  const renderer = createRenderDevice(canvas, context);
  renderer.setPixelRatio(1);
  renderer.toneMapping = ACESFilmicToneMapping;
  const limit = Math.min(renderer.capabilities.maxTextureSize, context.getParameter(context.MAX_RENDERBUFFER_SIZE));
  renderer.setClearColor(0x0a0805, 1);

  const width = canvas.clientWidth || window.innerWidth || 640;
  const height = canvas.clientHeight || window.innerHeight || 360;

  const scene = new Scene();
  scene.fog = new Fog(0x1a1308, 1.2, 7.5);

  const camera = new PerspectiveCamera(58, width / Math.max(1, height), 0.05, 30);
  camera.rotation.order = 'YXZ';

  const post = createPostFX(renderer);
  function resize(w: number, h: number): void {
    if (!(w > 0) || !(h > 0)) return;
    const size = renderSize(w, h, 540, limit);
    if (canvas.width !== size.width || canvas.height !== size.height) renderer.setSize(size.width, size.height, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    post.configure(size.width, size.height, false, 0.20);
  }
  resize(width, height);

  // ---- 贴图 ----
  const wallTex = makeWallTexture();
  const carpetTex = makeCarpetTexture();
  const ceilingTex = makeCeilingTexture();

  const wallMat = new MeshLambertMaterial({ map: wallTex });
  const floorMat = new MeshLambertMaterial({ map: carpetTex });
  const ceilMat = new MeshLambertMaterial({ map: ceilingTex });

  // ---- 走廊：一段 3 米宽、3 米高、12 米长的盒子内壁 ----
  const W = 3;
  const H = 3;
  const L = 12;

  const floor = new Mesh(new PlaneGeometry(W, L), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, -L / 2 + 1);

  const ceiling = new Mesh(new PlaneGeometry(W, L), ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, H, -L / 2 + 1);

  const left = new Mesh(new PlaneGeometry(L, H), wallMat);
  left.rotation.y = Math.PI / 2;
  left.position.set(-W / 2, H / 2, -L / 2 + 1);

  const right = new Mesh(new PlaneGeometry(L, H), wallMat);
  right.rotation.y = -Math.PI / 2;
  right.position.set(W / 2, H / 2, -L / 2 + 1);

  // 尽头那面墙：镜头正对它
  const endWall = new Mesh(new PlaneGeometry(W, H), wallMat);
  endWall.position.set(0, H / 2, -L + 1);

  const backWall = new Mesh(new PlaneGeometry(W, H), wallMat);
  backWall.rotation.y = Math.PI;
  backWall.position.set(0, H / 2, 2);

  scene.add(floor, ceiling, left, right, endWall, backWall);

  // ---- 灯光：天花板两盏脏灯 ----
  const ambient = new AmbientLight(0x3a2f18, 0.9);
  scene.add(ambient);

  const lamp1 = new PointLight(0xffe9b8, 22, 9, 2);
  lamp1.position.set(0, H - 0.25, -2.5);
  const lamp2 = new PointLight(0xffe0a0, 14, 8, 2);
  lamp2.position.set(0, H - 0.25, -7.5);
  scene.add(lamp1, lamp2);

  let elapsed = 0;
  let drift = 0;

  return {
    render(dt: number) {
      elapsed += dt;
      drift += dt * 0.09;

      // 手持感：低频漂移 + 高频微抖
      const swayX = Math.sin(elapsed * 0.42) * 0.13 + Math.sin(elapsed * 2.7) * 0.012;
      const swayY = Math.cos(elapsed * 0.31) * 0.06 + Math.cos(elapsed * 3.1) * 0.008;
      const push = (drift % 1.6) - 0.8;

      camera.position.set(swayX, 1.62 + swayY, -0.4 - push * 0.35);
      camera.rotation.set(
        Math.sin(elapsed * 0.23) * 0.012,
        Math.sin(elapsed * 0.17) * 0.035,
        Math.sin(elapsed * 0.29) * 0.006,
      );

      // 灯管呼吸
      const flicker = 0.86 + 0.14 * Math.sin(elapsed * 1.7) * Math.sin(elapsed * 0.6);
      lamp1.intensity = 22 * flicker;
      lamp2.intensity = 14 * (0.7 + 0.3 * Math.sin(elapsed * 2.3 + 1.2));

      post.render(scene, camera, 0.9 + 0.1 * flicker, 0.12);
    },
    resize,
    dispose() {
      floor.geometry.dispose();
      ceiling.geometry.dispose();
      left.geometry.dispose();
      right.geometry.dispose();
      endWall.geometry.dispose();
      backWall.geometry.dispose();
      wallTex.dispose();
      carpetTex.dispose();
      ceilingTex.dispose();
      wallMat.dispose();
      floorMat.dispose();
      ceilMat.dispose();
      post.dispose();
      renderer.dispose();
    },
  };
}
