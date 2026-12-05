import {
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';

/**
 * 轻量后处理：把场景渲到一张 RT 上，再用全屏 quad 做一次
 * 胶片噪点 + 暗角 + 色差 + 灯闪 + 轻微脏屏。
 * 不引 EffectComposer，避免多一层依赖和额外的 RT 开销。
 */
const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const fragmentShader = /* glsl */ `
precision highp float;

uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;
uniform float uFlicker;      // 灯闪系数 0..1
uniform float uStress;       // 0..1：实体越近越大，噪点更强
uniform float uGrain;
uniform float uVignette;
uniform float uAberration;

varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 uv = vUv;
  vec2 centered = uv - 0.5;
  float r2 = dot(centered, centered);

  // 色差：越靠边缘越明显
  float ab = uAberration * (0.35 + r2 * 2.4);
  vec3 col;
  col.r = texture2D(tDiffuse, uv + centered * ab).r;
  col.g = texture2D(tDiffuse, uv).g;
  col.b = texture2D(tDiffuse, uv - centered * ab).b;

  // 灯闪：整体亮度呼吸 + 随机熄灭
  float flick = uFlicker;
  col *= flick;

  // 胶片颗粒（每帧变化）
  float grain = hash(uv * uResolution + uTime * 60.0) - 0.5;
  col += grain * uGrain * (0.6 + uStress * 0.8);

  // 低频脏点
  float blot = hash(floor(uv * uResolution / 3.0));
  col *= 1.0 - step(0.9975, blot) * 0.35;

  // 暗角
  float vig = smoothstep(0.85, 0.15, r2 * uVignette * 3.2);
  col *= mix(0.55, 1.0, vig);

  // 后室偏黄绿，压一点蓝
  col.b *= 0.92;
  col.r *= 1.02;

  // 极轻的扫描线，增加"老录像"味
  col *= 1.0 - 0.03 * step(0.5, fract(uv.y * uResolution.y * 0.5));

  gl_FragColor = vec4(col, 1.0);
}
`;

export interface PostFX {
  render(renderer: WebGLRenderer, scene: Scene, camera: OrthographicCamera | object): void;
  setSize(width: number, height: number): void;
  setFlicker(value: number): void;
  setStress(value: number): void;
  dispose(): void;
}

export function createPostFX(width: number, height: number): PostFX {
  const target = new WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
    depthBuffer: true,
    stencilBuffer: false,
  });

  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      tDiffuse: { value: target.texture as Texture },
      uResolution: { value: [width, height] },
      uTime: { value: 0 },
      uFlicker: { value: 1 },
      uStress: { value: 0 },
      uGrain: { value: 0.11 },
      uVignette: { value: 1 },
      uAberration: { value: 0.006 },
    },
    depthTest: false,
    depthWrite: false,
  });

  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;

  const postScene = new Scene();
  postScene.add(quad);
  const postCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  let elapsed = 0;

  return {
    render(renderer, scene, camera) {
      elapsed += 0.016;
      material.uniforms.uTime!.value = elapsed;
      const cam = camera as never;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, cam);
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCamera);
    },
    setSize(w, h) {
      target.setSize(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)));
      (material.uniforms.uResolution!.value as number[])[0] = w;
      (material.uniforms.uResolution!.value as number[])[1] = h;
    },
    setFlicker(value) {
      material.uniforms.uFlicker!.value = value;
    },
    setStress(value) {
      material.uniforms.uStress!.value = value;
    },
    dispose() {
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}
