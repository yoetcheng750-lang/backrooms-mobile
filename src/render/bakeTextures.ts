import {
  DataTexture,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  Texture,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';

/**
 * 材质来源与烘焙器。
 *
 * 关键点：**不在每帧的片元着色器里算噪声**（Mali GPU 会掉帧）。
 *
 * 实际取用顺序（见 bakeLibrary）：
 *   1. 打包的 public/materials/*.webp（有就直接解码，最快）
 *   2. IndexedDB 里的烘焙缓存
 *   3. 都没有时才用 GPU 渲染一次并写回 IndexedDB（兜底）
 *
 * 所以 GPU 烘焙是最后手段，不是主路径。
 */

export type MaterialKind = 'wall' | 'carpet' | 'ceiling' | 'lamp';

export interface BakedMaterial {
  readonly albedo: Texture;
  readonly normal: Texture;
  readonly roughness: Texture;
  readonly size: number;
}

export type BakedLibrary = Record<MaterialKind, BakedMaterial>;

export const MATERIAL_VERSION = 'v3';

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

/** Seam-aware material surfaces evaluated only during baking. */
const fragmentShader = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform int uKind;
uniform int uChannel;
uniform float uSize;
uniform float uSeed;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21) + uSeed);
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float tileNoise(vec2 uv, vec2 period) {
  vec2 p = uv * period;
  vec2 i = floor(p);
  vec2 w = smoothstep(0.0, 1.0, fract(p));
  float a = hash(mod(i, period));
  float b = hash(mod(i + vec2(1.0, 0.0), period));
  float c = hash(mod(i + vec2(0.0, 1.0), period));
  float d = hash(mod(i + vec2(1.0), period));
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}

float layers(vec2 uv, vec2 period) {
  return tileNoise(uv, period) * 0.59 +
         tileNoise(uv, period * 2.0) * 0.27 +
         tileNoise(uv, period * 4.0) * 0.14;
}

struct Surface {
  vec3 color;
  float height;
  float roughness;
};

Surface sampleMaterial(vec2 uv) {
  if (uKind == 0) {
    float fiber = layers(uv, vec2(145.0, 370.0));
    float band = 0.5 + 0.5 * cos(6.2831853 * uv.x * 18.0);
    float thread = pow(0.5 + 0.5 * cos(6.2831853 * uv.x * 144.0), 4.0);
    float printPattern = pow(abs(sin(3.14159265 * (uv.x * 18.0 + uv.y * 12.0))), 12.0) *
                         pow(abs(sin(3.14159265 * (uv.x * 18.0 - uv.y * 12.0))), 8.0);
    float roll = abs(fract(uv.x * 3.0 + 0.5) - 0.5);
    float joint = 1.0 - smoothstep(0.001, 0.012, roll);
    float warp = layers(uv, vec2(7.0, 3.0));
    float wet = smoothstep(0.56, 0.78, layers(uv + vec2(warp * 0.06, 0.0), vec2(8.0, 3.0)));
    float lower = (1.0 - smoothstep(0.02, 0.28, uv.y)) * (0.35 + 0.65 * wet);
    float mold = lower * smoothstep(0.57, 0.84, tileNoise(uv, vec2(77.0, 39.0)));
    vec3 color = mix(vec3(0.61, 0.54, 0.35), vec3(0.79, 0.72, 0.52), 0.40 + band * 0.28 + fiber * 0.12);
    color *= 0.96 + printPattern * 0.065 + thread * 0.028 + warp * 0.09;
    color = mix(color, vec3(0.40, 0.34, 0.22), wet * 0.20 + lower * 0.21 + joint * 0.25);
    color = mix(color, vec3(0.32, 0.34, 0.23), mold * 0.43);
    return Surface(color, fiber * 0.25 + band * 0.03 + thread * 0.065 - joint * 0.17 + wet * 0.045,
                   0.86 + fiber * 0.11 - wet * 0.19);
  }
  if (uKind == 1) {
    float tufts = layers(uv, vec2(415.0, 196.0));
    float yarn = tileNoise(uv, vec2(232.0, 504.0));
    float nap = layers(uv, vec2(52.0, 18.0));
    float stain = smoothstep(0.49, 0.74, layers(uv, vec2(6.0, 5.0)));
    float pressed = smoothstep(0.40, 0.70, layers(uv, vec2(13.0, 5.0)));
    vec3 color = mix(vec3(0.31, 0.255, 0.17), vec3(0.56, 0.49, 0.345), tufts * 0.65 + yarn * 0.19 + nap * 0.16);
    color = mix(color, color * vec3(0.69, 0.67, 0.61), stain * 0.65);
    return Surface(color * (0.92 + pressed * 0.16), (tufts * 0.66 + yarn * 0.27) * (1.0 - pressed * 0.38),
                   0.89 + nap * 0.10 - stain * 0.13);
  }
  if (uKind == 2) {
    vec2 cell = abs(fract(uv * 5.0 + 0.5) - 0.5);
    float seam = 1.0 - smoothstep(0.008, 0.026, min(cell.x, cell.y));
    float pores = smoothstep(0.55, 0.79, tileNoise(uv, vec2(240.0, 225.0)));
    float dust = layers(uv, vec2(15.0, 19.0));
    float tileShade = hash(mod(floor(uv * 5.0), 5.0));
    vec3 color = mix(vec3(0.60, 0.60, 0.51), vec3(0.78, 0.76, 0.66), dust * 0.64 + tileShade * 0.36);
    color = mix(color, vec3(0.31, 0.31, 0.26), seam * 0.7 + pores * 0.29);
    return Surface(color, 0.75 - seam * 0.42 - pores * 0.23, 0.86 + dust * 0.12);
  }
  float edge = smoothstep(0.78, 0.99, 2.0 * max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  float prism = 0.5 + 0.5 * cos(6.2831853 * uv.y * 36.0);
  float dust = layers(uv, vec2(36.0, 24.0));
  vec3 color = mix(vec3(0.99, 0.96, 0.85), vec3(0.55, 0.49, 0.35), edge * 0.62 + dust * 0.27);
  return Surface(color * (0.88 + prism * 0.12), prism * 0.22 - edge * 0.31, 0.56 + dust * 0.23);
}

void main() {
  Surface surface = sampleMaterial(vUv);
  if (uChannel == 0) {
    gl_FragColor = vec4(surface.color, 1.0);
  } else if (uChannel == 1) {
    float strength = (uKind == 1 ? 1.7 : 1.25) * uSize / 1024.0;
    vec3 normal = normalize(vec3(-dFdx(surface.height) * strength, -dFdy(surface.height) * strength, 1.0));
    gl_FragColor = vec4(normal * 0.5 + 0.5, 1.0);
  } else {
    gl_FragColor = vec4(vec3(surface.roughness), 1.0);
  }
}
`;

const DB_NAME = 'backrooms-assets';
const STORE = 'baked';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let expired = false;
    const timeout = window.setTimeout(() => {
      expired = true;
      reject(new Error('材质缓存连接超时'));
    }, 1800);
    const fail = (): void => {
      window.clearTimeout(timeout);
      expired = true;
      reject(request.error ?? new Error('材质缓存不可用'));
    };
    request.onblocked = () => {
      window.clearTimeout(timeout);
      expired = true;
      reject(new Error('材质缓存升级被阻塞'));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      window.clearTimeout(timeout);
      if (expired) request.result.close();
      else resolve(request.result);
    };
    request.onerror = fail;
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
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'flipY', colorSpaceConversion: 'none' });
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
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('无法建立材质转码画布'));
  const imageData = ctx.createImageData(size, size);
  const stride = size * 4;
  for (let y = 0; y < size; y += 1) {
    imageData.data.set(buffer.subarray(y * stride, (y + 1) * stride), (size - 1 - y) * stride);
  }
  ctx.putImageData(imageData, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error('材质 PNG 转码失败'));
  }, 'image/png'));
}

export interface BakeProgress {
  (done: number, total: number, label: string): void;
}

export interface BakeOptions {
  readonly renderer: WebGLRenderer;
  /** 基础分辨率；各材质会按下面的比例缩放 */
  readonly size: number;
  readonly onProgress?: BakeProgress;
  readonly signal?: AbortSignal;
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

/** Runtime only reads local files. Keep the existing bake as recovery for a damaged bundle. */
async function readPackagedMaterial(kind: Exclude<MaterialKind, 'lamp'>, size: number, signal?: AbortSignal): Promise<BakedMaterial> {
  const textures: Texture[] = [];
  try {
    for (const suffix of ['color', 'normal'] as const) {
      const response = await fetch(`${import.meta.env.BASE_URL}materials/${kind}-${suffix}.webp`, { signal });
      if (!response.ok) throw new Error(`材质 ${kind}-${suffix} 无法读取`);
      const bitmap = await createImageBitmap(await response.blob(), {
        resizeWidth: size, resizeHeight: size, resizeQuality: 'high', colorSpaceConversion: 'none', imageOrientation: 'flipY',
      });
      const texture = new Texture(bitmap);
      texture.flipY = false;
      texture.anisotropy = 8;
      texture.wrapS = texture.wrapT = RepeatWrapping;
      if (kind === 'carpet') texture.repeat.setScalar(2);
      if (suffix === 'color') texture.colorSpace = 'srgb';
      texture.needsUpdate = true;
      textures.push(texture);
      signal?.throwIfAborted();
    }
    const roughness = new DataTexture(new Uint8Array([236, 236, 236, 255]), 1, 1);
    roughness.needsUpdate = true;
    return { albedo: textures[0]!, normal: textures[1]!, roughness, size };
  } catch (error) {
    textures.forEach(disposeBakedTexture);
    throw error;
  }
}

/** 取四种材质：打包 WebP → IndexedDB 缓存 → GPU 烘焙（兜底）。 */
export async function bakeLibrary(options: BakeOptions): Promise<BakedLibrary> {
  const { renderer, size, onProgress, signal } = options;
  signal?.throwIfAborted();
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
      if (kind !== 'lamp') {
        try {
          result[kind] = await readPackagedMaterial(kind, kindSize, signal);
        } catch {
          signal?.throwIfAborted();
        }
        if (result[kind]) {
          onProgress?.(index + 1, total, kind);
          continue;
        }
      }
      const key = `${MATERIAL_VERSION}:${kind}:${kindSize}`;
      const cached = await readCache(key);
      signal?.throwIfAborted();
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
          signal?.throwIfAborted();
          const target = ensureTarget(kindSize);
          renderer.setRenderTarget(target);
          renderer.render(scene, camera);
          blobs.push(await readPixels(renderer, target));
          renderer.setRenderTarget(previousTarget);
          // RAF can be suspended indefinitely in the background. Yield without
          // keeping the bake dependent on a visible frame.
          await new Promise<void>(resolve => window.setTimeout(resolve, 0));
        }
        result[kind] = await decodeMaterial(blobs, kindSize);
        // Cache persistence is optional; it must not hold the loading screen open.
        void writeCache(key, blobs);
      }
      signal?.throwIfAborted();
      onProgress?.(index + 1, total, kind);
    }
    return result;
  } catch (error) {
    disposeBakedLibrary(result);
    throw error;
  } finally {
    if (!renderer.getContext().isContextLost()) renderer.setRenderTarget(previousTarget);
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
    bytes += material.size * material.size * 4 * 2;
    bytes += material.roughness instanceof DataTexture ? 4 : material.size * material.size * 4;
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
