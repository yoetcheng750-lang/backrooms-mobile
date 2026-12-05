import {
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Texture,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';

/**
 * 材质烘焙器。
 *
 * 关键点：**不在每帧的片元着色器里算噪声**（Mali GPU 会掉帧）。
 * 首次进入（或材质版本/画质变化时）用 GPU 渲染一次，把
 * albedo / normal / roughness 存成 PNG 放进 IndexedDB，之后直接读缓存。
 */

export type MaterialKind = 'wall' | 'carpet' | 'ceiling' | 'lamp';

export interface BakedMaterial {
  readonly albedo: Texture;
  readonly normal: Texture;
  readonly roughness: Texture;
  readonly size: number;
}

export type BakedLibrary = Record<MaterialKind, BakedMaterial>;

const MATERIAL_VERSION = 'v1';

const KIND_ID: Record<MaterialKind, number> = {
  wall: 0,
  carpet: 1,
  ceiling: 2,
  lamp: 3,
};

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** 一次算好：albedo(g=height) / normal / roughness 都从这个高度场派生 */
const fragmentShader = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform int uKind;      // 0 墙纸 1 地毯 2 天花板 3 灯罩
uniform int uChannel;   // 0 albedo 1 normal 2 roughness
uniform float uSize;
uniform float uSeed;

// ---------- 噪声（只在烘焙时算一次） ----------
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21) + uSeed);
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// 可平铺：对坐标取周期
float vnoiseTile(vec2 p, float period) {
  return vnoise(mod(p, period));
}

float fbm(vec2 p, float period) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * vnoiseTile(p, period);
    p *= 2.0;
    period *= 2.0;
    a *= 0.5;
  }
  return v;
}

float heightField(vec2 uv) {
  if (uKind == 0) {
    // 墙纸：竖条纹 + 细花纹 + 水渍
    float stripes = smoothstep(0.35, 0.65, 0.5 + 0.5 * sin(uv.x * 6.2831 * 24.0));
    float weave = fbm(uv * 220.0, 220.0);
    float motif = smoothstep(0.55, 0.75, fbm(uv * 26.0, 26.0));
    float water = fbm(uv * 4.0, 4.0);
    return stripes * 0.25 + weave * 0.35 + motif * 0.18 + water * 0.22;
  }
  if (uKind == 1) {
    // 地毯：高频纤维 + 低频色块
    float fibers = fbm(uv * 400.0, 400.0);
    float clumps = fbm(uv * 18.0, 18.0);
    float wear = smoothstep(0.45, 0.7, fbm(uv * 9.0, 9.0));
    return fibers * 0.6 + clumps * 0.3 + wear * 0.1;
  }
  if (uKind == 2) {
    // 天花板：方格 + 孔洞
    vec2 cell = fract(uv * 4.0);
    float seam = step(0.965, max(cell.x, cell.y)) + step(max(cell.x, cell.y), 0.02);
    float holes = smoothstep(0.62, 0.95, fbm(uv * 320.0, 320.0));
    return holes * 0.5 + (1.0 - clamp(seam, 0.0, 1.0)) * 0.35 + fbm(uv * 12.0, 12.0) * 0.15;
  }
  // 灯罩：发光面板 + 边缘脏污
  vec2 c = abs(uv - 0.5) * 2.0;
  float edge = smoothstep(0.86, 1.0, max(c.x, c.y));
  return 1.0 - edge * 0.8 + fbm(uv * 90.0, 90.0) * 0.1;
}

vec3 albedoColor(vec2 uv, float h) {
  if (uKind == 0) {
    vec3 base = vec3(0.80, 0.72, 0.44);
    float stripes = smoothstep(0.4, 0.6, 0.5 + 0.5 * sin(uv.x * 6.2831 * 24.0));
    base *= 0.88 + stripes * 0.12;

    // 水渍与霉斑（低频）
    float water = fbm(uv * 5.0, 5.0);
    base = mix(base, vec3(0.42, 0.34, 0.16), smoothstep(0.55, 0.8, water) * 0.55);
    float mould = smoothstep(0.66, 0.85, fbm(uv * 13.0, 13.0));
    base = mix(base, vec3(0.18, 0.19, 0.13), mould * 0.5);

    // 靠近地面更脏（UV.y 越大越接近地面）
    float grime = smoothstep(0.55, 1.0, uv.y);
    base = mix(base, base * 0.55, grime * 0.75);

    // 接缝与翘边
    float seam = smoothstep(0.02, 0.0, abs(uv.x - floor(uv.x * 4.0) / 4.0));
    base = mix(base, vec3(0.22, 0.19, 0.10), seam * 0.6);

    return base * (0.82 + h * 0.36);
  }
  if (uKind == 1) {
    vec3 base = vec3(0.52, 0.44, 0.25);
    float stain = smoothstep(0.5, 0.8, fbm(uv * 7.0, 7.0));
    base = mix(base, vec3(0.26, 0.22, 0.12), stain * 0.6);
    float wear = smoothstep(0.5, 0.75, fbm(uv * 11.0, 11.0));
    base = mix(base, vec3(0.62, 0.55, 0.36), wear * 0.35);
    return base * (0.7 + h * 0.6);
  }
  if (uKind == 2) {
    vec3 base = vec3(0.72, 0.68, 0.55);
    float spot = smoothstep(0.6, 0.85, fbm(uv * 16.0, 16.0));
    base = mix(base, vec3(0.34, 0.32, 0.22), spot * 0.55);
    return base * (0.78 + h * 0.34);
  }
  // 灯罩：自发光面板
  vec3 base = vec3(1.0, 0.96, 0.84);
  float dirt = smoothstep(0.55, 0.9, fbm(uv * 22.0, 22.0));
  return mix(base, vec3(0.55, 0.48, 0.32), dirt * 0.7);
}

void main() {
  vec2 uv = vUv;

  if (uChannel == 0) {
    float h = heightField(uv);
    gl_FragColor = vec4(albedoColor(uv, h), 1.0);
    return;
  }

  if (uChannel == 1) {
    // 法线：对高度场求梯度
    float e = 1.5 / uSize;
    float hL = heightField(uv - vec2(e, 0.0));
    float hR = heightField(uv + vec2(e, 0.0));
    float hD = heightField(uv - vec2(0.0, e));
    float hU = heightField(uv + vec2(0.0, e));
    float strength = uKind == 1 ? 3.0 : 1.6;
    vec3 n = normalize(vec3((hL - hR) * strength, (hD - hU) * strength, 1.0));
    gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
    return;
  }

  // 粗糙度：单通道写进 R，其余通道留 0
  float h = heightField(uv);
  float rough;
  if (uKind == 0) rough = 0.86 + h * 0.12;
  else if (uKind == 1) rough = 0.92 + h * 0.08;
  else if (uKind == 2) rough = 0.9 + h * 0.08;
  else rough = 0.35 + h * 0.25;
  gl_FragColor = vec4(vec3(rough), 1.0);
}
`;

const DB_NAME = 'backrooms-assets';
const STORE = 'baked';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readCache(key: string): Promise<Blob[] | null> {
  try {
    const db = await openDb();
    try {
      return await new Promise<Blob[] | null>((resolve) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => {
          const blobs: unknown = req.result;
          resolve(Array.isArray(blobs) && blobs.length === 3 &&
            blobs.every((blob) => blob instanceof Blob && blob.size > 0) ? blobs : null);
        };
        req.onerror = tx.onabort = () => resolve(null);
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

async function writeCache(key: string, blobs: Blob[]): Promise<void> {
  try {
    const db = await openDb();
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(blobs, key);
        tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
      });
    } finally {
      db.close();
    }
  } catch {
    /* Cache writes are optional. */
  }
}

async function blobToTexture(blob: Blob, isColor: boolean): Promise<Texture> {
  const bitmap = await createImageBitmap(blob);
  const texture = new Texture(bitmap);
  texture.needsUpdate = true;
  texture.flipY = false;
  texture.anisotropy = 4;
  if (isColor) texture.colorSpace = 'srgb';
  return texture;
}

function readPixels(renderer: WebGLRenderer, target: WebGLRenderTarget): Promise<Blob> {
  const size = target.width;
  const buffer = new Uint8Array(size * size * 4);
  renderer.readRenderTargetPixels(target, 0, 0, size, size, buffer);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const imageData = new ImageData(new Uint8ClampedArray(buffer), size, size);

  // WebGL 的 y 轴朝上，画到 canvas 要翻一次
  const flipped = document.createElement('canvas');
  flipped.width = size;
  flipped.height = size;
  const fctx = flipped.getContext('2d')!;
  fctx.putImageData(imageData, 0, 0);
  ctx.translate(0, size);
  ctx.scale(1, -1);
  ctx.drawImage(flipped, 0, 0);

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'));
}

export interface BakeProgress {
  (done: number, total: number, label: string): void;
}

export interface BakeOptions {
  readonly renderer: WebGLRenderer;
  /** 基础分辨率；各材质会按下面的比例缩放 */
  readonly size: number;
  readonly onProgress?: BakeProgress;
}

/**
 * 每种材质的分辨率系数。
 * 墙纸和地毯是玩家看得最多的，保持满分辨率；
 * 天花板和灯罩离得远、面积小，减半以省显存与带宽。
 */
const SIZE_FACTOR: Record<MaterialKind, number> = {
  wall: 1,
  carpet: 1,
  ceiling: 0.5,
  lamp: 0.25,
};

function sizeFor(kind: MaterialKind, base: number): number {
  return Math.max(64, Math.round((base * SIZE_FACTOR[kind]) / 2) * 2);
}

/** 烘焙四种材质；有缓存就直接读 */
export async function bakeLibrary(options: BakeOptions): Promise<BakedLibrary> {
  const { renderer, size, onProgress } = options;
  const kinds: MaterialKind[] = ['wall', 'carpet', 'ceiling', 'lamp'];
  const total = kinds.length;
  const result = {} as BakedLibrary;

  const quad = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uKind: { value: 0 },
      uChannel: { value: 0 },
      uSize: { value: size },
      uSeed: { value: 1.0 },
    },
  }));
  const scene = new Scene();
  scene.add(quad);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const rt = { current: null as WebGLRenderTarget | null, size: 0 };

  const ensureTarget = (edge: number): WebGLRenderTarget => {
    if (rt.current && rt.size === edge) return rt.current;
    rt.current?.dispose();
    rt.current = new WebGLRenderTarget(edge, edge, { depthBuffer: false, stencilBuffer: false });
    rt.size = edge;
    return rt.current;
  };

  const previousTarget = renderer.getRenderTarget();
  try {
    for (const [index, kind] of kinds.entries()) {
      const kindSize = sizeFor(kind, size);
      const key = `${MATERIAL_VERSION}:${kind}:${kindSize}`;
      const cached = await readCache(key);
      if (cached) {
        // An interrupted or older write may contain blobs that cannot be decoded.
        try {
          result[kind] = await decodeMaterial(cached, kindSize);
        } catch {
          // Regenerate and replace the failed entry below.
        }
      }
      if (!result[kind]) {
        const material = quad.material as ShaderMaterial;
        const blobs: Blob[] = [];
        for (let channel = 0; channel < 3; channel += 1) {
          material.uniforms.uKind!.value = KIND_ID[kind];
          material.uniforms.uChannel!.value = channel;
          material.uniforms.uSize!.value = kindSize;
          material.uniforms.uSeed!.value = 1.0 + KIND_ID[kind] * 7.3;
          const target = ensureTarget(kindSize);
          renderer.setRenderTarget(target);
          renderer.render(scene, camera);
          blobs.push(await readPixels(renderer, target));
          renderer.setRenderTarget(previousTarget);
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        result[kind] = await decodeMaterial(blobs, kindSize);
        await writeCache(key, blobs);
      }
      onProgress?.(index + 1, total, kind);
    }
    return result;
  } catch (error) {
    disposeBakedLibrary(result);
    throw error;
  } finally {
    renderer.setRenderTarget(previousTarget);
    quad.geometry.dispose();
    (quad.material as ShaderMaterial).dispose();
    rt.current?.dispose();
  }
}

function disposeBakedTexture(texture: Texture): void {
  texture.dispose();
  const bitmap: unknown = texture.image;
  if (bitmap instanceof ImageBitmap) bitmap.close();
}

async function decodeMaterial(blobs: Blob[], size: number): Promise<BakedMaterial> {
  const textures: Texture[] = [];
  try {
    for (const [index, blob] of blobs.entries()) {
      const texture = await blobToTexture(blob, index === 0);
      textures.push(texture);
      const bitmap: unknown = texture.image;
      if (!(bitmap instanceof ImageBitmap) || bitmap.width !== size || bitmap.height !== size) {
        throw new Error('材质缓存的贴图尺寸不正确');
      }
    }
    return { albedo: textures[0]!, normal: textures[1]!, roughness: textures[2]!, size };
  } catch (error) {
    textures.forEach(disposeBakedTexture);
    throw error;
  }
}

export function disposeBakedLibrary(library: Partial<BakedLibrary>): void {
  for (const { albedo, normal, roughness } of Object.values(library)) {
    [albedo, normal, roughness].forEach(disposeBakedTexture);
  }
}

/** 估算贴图显存占用（MB），perf 叠加层用 */
export function estimateTextureMemory(library: BakedLibrary): number {
  let bytes = 0;
  for (const material of Object.values(library)) {
    bytes += material.size * material.size * 4 * 3;
  }
  return bytes / 1024 / 1024;
}

/** 各材质的分辨率摘要，调试图层用 */
export function describeSizes(library: BakedLibrary): string {
  return (Object.entries(library) as Array<[MaterialKind, { size: number }]>)
    .map(([kind, material]) => `${kind}:${material.size}`)
    .join(' ');
}

/** 清缓存（调试用） */
export async function clearBakedCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* ignore */
  }
}
