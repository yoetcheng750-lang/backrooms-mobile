import {
  CanvasTexture,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
} from 'three';

/**
 * 全部贴图都用 Canvas 现场画，仓库里不带任何图片素材。
 * 后室的质感就靠这几张脏黄贴图：墙纸、潮湿地毯、吸音板。
 */

function makeCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function noise(
  ctx: CanvasRenderingContext2D,
  size: number,
  count: number,
  alpha: number,
  spread: number,
): void {
  for (let i = 0; i < count; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const v = Math.random() * spread;
    ctx.fillStyle = `rgba(${v < spread / 2 ? 0 : 255},${v < spread / 2 ? 0 : 255},${v < spread / 2 ? 0 : 255},${alpha})`;
    ctx.fillRect(x, y, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}

/** 老式黄色墙纸：竖向条纹 + 斑点 + 泛黄污渍 */
export function makeWallTexture(size = 256): Texture {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d')!;

  const base = ctx.createLinearGradient(0, 0, 0, size);
  base.addColorStop(0, '#cdbc7a');
  base.addColorStop(0.5, '#c6b46f');
  base.addColorStop(1, '#b8a563');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // 竖向细条纹
  for (let x = 0; x < size; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? 'rgba(150,132,72,.18)' : 'rgba(214,197,138,.16)';
    ctx.fillRect(x, 0, 3, size);
  }

  // 泛黄污渍
  for (let i = 0; i < 14; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 18 + Math.random() * 60;
    const stain = ctx.createRadialGradient(x, y, 0, x, y, r);
    stain.addColorStop(0, 'rgba(120,96,40,.16)');
    stain.addColorStop(1, 'rgba(120,96,40,0)');
    ctx.fillStyle = stain;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  noise(ctx, size, 4200, 0.05, 200);

  const tex = new CanvasTexture(canvas);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** 潮湿地毯：暗黄褐色 + 短绒噪点 + 接缝 */
export function makeCarpetTexture(size = 256): Texture {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#8b7a45';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 9000; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const dark = Math.random() > 0.55;
    ctx.fillStyle = dark ? 'rgba(60,50,24,.35)' : 'rgba(186,170,116,.22)';
    ctx.fillRect(x, y, 1, 1 + Math.random() * 2);
  }

  // 潮斑
  for (let i = 0; i < 8; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 30 + Math.random() * 70;
    const damp = ctx.createRadialGradient(x, y, 0, x, y, r);
    damp.addColorStop(0, 'rgba(40,34,16,.22)');
    damp.addColorStop(1, 'rgba(40,34,16,0)');
    ctx.fillStyle = damp;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // 接缝
  ctx.strokeStyle = 'rgba(40,34,16,.30)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, size, size);

  const tex = new CanvasTexture(canvas);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** 天花板吸音板：浅灰黄方格 + 霉点 */
export function makeCeilingTexture(size = 256): Texture {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#b3ab8c';
  ctx.fillRect(0, 0, size, size);

  noise(ctx, size, 5000, 0.09, 220);

  ctx.strokeStyle = 'rgba(70,64,44,.55)';
  ctx.lineWidth = 3;
  const half = size / 2;
  ctx.strokeRect(0, 0, half, half);
  ctx.strokeRect(half, 0, half, half);
  ctx.strokeRect(0, half, half, half);
  ctx.strokeRect(half, half, half, half);

  for (let i = 0; i < 10; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 6 + Math.random() * 22;
    const mould = ctx.createRadialGradient(x, y, 0, x, y, r);
    mould.addColorStop(0, 'rgba(60,58,30,.30)');
    mould.addColorStop(1, 'rgba(60,58,30,0)');
    ctx.fillStyle = mould;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  const tex = new CanvasTexture(canvas);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * Smiler 的脸：一张发光的嘴和两只眼睛，画在透明画布上，
 * 贴到 Sprite 上永远正对相机 —— 就这样盯着你。
 */
export function makeSmilerFace(size = 512): Texture {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  ctx.clearRect(0, 0, size, size);

  // 外发光
  ctx.shadowColor = 'rgba(255, 240, 190, 0.9)';
  ctx.shadowBlur = size * 0.06;
  ctx.fillStyle = '#fff3c8';
  ctx.strokeStyle = '#fff3c8';

  // 两只眼：细长的、向下弯的月牙
  const eye = (x: number, dir: number): void => {
    ctx.beginPath();
    ctx.moveTo(x - size * 0.075, c - size * 0.09);
    ctx.quadraticCurveTo(x, c - size * 0.155, x + size * 0.075, c - size * 0.09);
    ctx.quadraticCurveTo(x, c - size * 0.12, x - size * 0.075, c - size * 0.09);
    ctx.closePath();
    ctx.fill();
    void dir;
  };
  eye(c - size * 0.135, -1);
  eye(c + size * 0.135, 1);

  // 咧嘴：一条很宽的弧
  ctx.lineWidth = size * 0.045;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(c, c + size * 0.02, size * 0.26, Math.PI * 0.16, Math.PI * 0.84);
  ctx.stroke();

  // 牙缝：几道暗线把弧切开
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = size * 0.012;
  for (let i = 1; i < 7; i += 1) {
    const t = Math.PI * 0.16 + (Math.PI * 0.68 * i) / 7;
    const r0 = size * 0.235;
    const r1 = size * 0.29;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(t) * r0, c + size * 0.02 + Math.sin(t) * r0);
    ctx.lineTo(c + Math.cos(t) * r1, c + size * 0.02 + Math.sin(t) * r1);
    ctx.stroke();
  }

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** 高清 PBR 贴图（从 public/textures/ 加载，失败就继续用程序化贴图） */
import { TextureLoader, type Texture as ThreeTexture } from 'three';

export interface HdTextureSet {
  readonly albedo?: ThreeTexture;
  readonly normal?: ThreeTexture;
}

const loader = new TextureLoader();

function loadOne(url: string, isColor: boolean): Promise<ThreeTexture | undefined> {
  return new Promise((resolve) => {
    loader.load(
      url,
      (texture) => {
        texture.wrapS = RepeatWrapping;
        texture.wrapT = RepeatWrapping;
        texture.anisotropy = 4;
        if (isColor) texture.colorSpace = SRGBColorSpace;
        resolve(texture);
      },
      undefined,
      () => resolve(undefined),
    );
  });
}

/**
 * 异步加载一整套高清贴图。任何一张失败都返回 undefined，
 * 调用方保留程序化贴图即可。
 */
export async function loadHdSet(base: string, name: string): Promise<HdTextureSet> {
  const [albedo, normal] = await Promise.all([
    loadOne(`${base}textures/${name}-albedo.jpg`, true),
    loadOne(`${base}textures/${name}-normal.png`, false),
  ]);
  return { albedo, normal };
}
