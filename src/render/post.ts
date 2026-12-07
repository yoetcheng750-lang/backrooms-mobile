import {
  HalfFloatType,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  WebGLRenderTarget,
  type Camera,
  type WebGLRenderer,
} from 'three';

import { GAME_CONFIG } from '../config';
import { setPostResolution } from './postResolution';

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const fragmentShader = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uExposure;
uniform float uStress;
uniform float uFilm;
uniform float uHide;
uniform float uSharpness;
uniform vec4 uAnalog;
uniform float uHeat;
uniform vec2 uResolution;
uniform float uVignette;
uniform float uAberration;
uniform float uGrain;
uniform float uScanline;
uniform float uWarmGrade;
uniform float uCamcorder;
varying vec2 vUv;

float luma(vec3 color) {
  return dot(color, vec3(0.299, 0.587, 0.114));
}

vec3 fxaa(vec2 uv) {
  vec2 px = 1.0 / max(uResolution, vec2(1.0));
  vec3 nw = texture2D(tDiffuse, uv + vec2(-1.0, -1.0) * px).rgb;
  vec3 ne = texture2D(tDiffuse, uv + vec2( 1.0, -1.0) * px).rgb;
  vec3 sw = texture2D(tDiffuse, uv + vec2(-1.0,  1.0) * px).rgb;
  vec3 se = texture2D(tDiffuse, uv + vec2( 1.0,  1.0) * px).rgb;
  vec3 center = texture2D(tDiffuse, uv).rgb;
  float lNW = luma(nw);
  float lNE = luma(ne);
  float lSW = luma(sw);
  float lSE = luma(se);
  float lM = luma(center);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  vec2 direction = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
  float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
  float inverse = 1.0 / (min(abs(direction.x), abs(direction.y)) + reduce);
  direction = clamp(direction * inverse, vec2(-8.0), vec2(8.0)) * px;
  vec3 a = 0.5 * (texture2D(tDiffuse, uv + direction * (1.0 / 3.0 - 0.5)).rgb +
                  texture2D(tDiffuse, uv + direction * (2.0 / 3.0 - 0.5)).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture2D(tDiffuse, uv + direction * -0.5).rgb +
                              texture2D(tDiffuse, uv + direction * 0.5).rgb);
  float lB = luma(b);
  return (lB < lMin || lB > lMax) ? a : b;
}

void main() {
  vec2 px = 1.0 / max(uResolution, vec2(1.0));
  float tick = floor(uAnalog.x * 12.0);
  float jump = step(.992, fract(sin(tick * 1.916) * 1831.57));
  vec2 uv = vUv + vec2((jump * .0024 + sin(uAnalog.x * 2.8) * .00035) * uAnalog.y, 0.0);
  uv.x += sin(uv.y * 63.0 + uAnalog.x * 3.0) * uHeat * .003;
  vec3 color = fxaa(uv);
  vec2 radial = (vUv - 0.5) * vec2(1.15, 1.0);
  float edgeLens = smoothstep(0.18, 0.72, length(radial));
  // 镜头色差：R 与 G 沿径向朝相反方向错开，越靠画面边缘越强。
  // 之前只按左右水平错开 R/B 且强度绑在 VHS 上，只在边缘轻微发青；
  // 这里改成常驻的红绿描边，中心几乎不动、四角最明显。
  vec2 abDir = normalize(radial + vec2(1e-6));
  float abAmount = uAberration * (0.12 + edgeLens * edgeLens * 1.9) * 6.0 * px.x * (1.0 + uAnalog.y * 0.5);
  if (abAmount > 0.00001) {
    color.r = texture2D(tDiffuse, uv + abDir * abAmount).r;
    color.g = texture2D(tDiffuse, uv - abDir * abAmount * 0.75).g;
    color.b = mix(color.b, texture2D(tDiffuse, uv - abDir * abAmount * 0.35).b, 0.5);
  }
  if (uAnalog.z > .025) {
    vec2 blurAxis = normalize(radial + vec2(0.0001)) * px * (4.0 + edgeLens * 3.0) * uAnalog.z;
    vec3 offA = texture2D(tDiffuse, uv + blurAxis).rgb;
    vec3 offB = texture2D(tDiffuse, uv - blurAxis).rgb;
    color = mix(color, (offA + offB) * .5, uAnalog.z * (.38 + edgeLens * .16));
  }
  vec3 average = (texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb +
                  texture2D(tDiffuse, vUv - vec2(px.x, 0.0)).rgb +
                  texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb +
                  texture2D(tDiffuse, vUv - vec2(0.0, px.y)).rgb) * 0.25;
  color += (color - average) * uSharpness;
  vec2 centered = (vUv - 0.5) * vec2(1.15, 1.0);
  float vignette = smoothstep(0.055, 0.49, dot(centered, centered));
  float hideVignette = uHide * smoothstep(0.02, 0.56, dot(centered, centered));
  color *= uExposure * (1.0 - vignette * (uVignette + uFilm * 0.12 + uStress * 0.08));
  color *= 1.0 - hideVignette * 0.31;
  color = mix(color, vec3(luma(color)) * vec3(1.055, 1.0, 0.91), uWarmGrade);
  color *= vec3(1.018, 1.0, 0.965);
  float noise = fract(sin(dot(floor(gl_FragCoord.xy / 3.0),vec2(12.9898,78.233)) + tick) * 43758.5453) - .5;
  float scan = sin(gl_FragCoord.y * 1.2);
  color = mix(color, vec3(luma(color)), .16 * uAnalog.y);
  color *= (1.0 - .07 * uAnalog.y) * (1.0 - uAnalog.w) + scan * uScanline * uAnalog.y;
  color += noise * uGrain * (1.0 + jump * .25) * uAnalog.y;
  // 蒸汽灼烧：热感从画面边缘往内压，橙红色随时间轻微跳动。
  if (uHeat > 0.001) {
    float burn = uHeat * (0.22 + edgeLens * 0.85);
    float flicker = 0.86 + 0.14 * sin(uAnalog.x * 37.0);
    vec3 ember = vec3(1.0, 0.34, 0.12) * burn * flicker;
    color += ember;
    color *= 1.0 - uHeat * 0.12;
  }
  // A light, in-pipeline colour tape grade, not a second scene or a DOM texture.
  if (uCamcorder > .5) {
    color = mix(color, vec3(luma(color)), .11);
    color = color * vec3(1.015, 1.005, .975) * .96 + .007;
    color += noise * .014 * (1.0 - clamp(luma(color), 0.0, 1.0) * .5);
  }
  gl_FragColor = vec4(max(color,0.0), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createPostFX(renderer: WebGLRenderer) {
  const target = new WebGLRenderTarget(1, 1, { depthBuffer: true, stencilBuffer: false });
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      tDiffuse: { value: target.texture },
      uExposure: { value: 0.97 },
      uStress: { value: 0 },
      uFilm: { value: 0.12 },
      uHide: { value: 0 },
      uSharpness: { value: -0.035 },
      uAnalog: { value: new Float32Array(4) },
      uHeat: { value: 0 },
      uVignette: { value: GAME_CONFIG.post.vignetteStrength },
      uGrain: { value: GAME_CONFIG.post.grainStrength },
      uScanline: { value: GAME_CONFIG.post.scanlineStrength },
      uWarmGrade: { value: GAME_CONFIG.post.warmGrade },
      uCamcorder: { value: 0 },
      uAberration: { value: GAME_CONFIG.post.aberration },
      uResolution: { value: new Float32Array([1, 1]) },
    },
    depthTest: false,
    depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  scene.add(quad);

  return {
    configure(width: number, height: number, hdr: boolean, film: number) {
      const type = hdr && renderer.extensions.has('EXT_color_buffer_float') ? HalfFloatType : UnsignedByteType;
      if (target.texture.type !== type) {
        target.dispose();
        target.texture.type = type;
      }
      const pixelWidth = Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 1;
      const pixelHeight = Number.isFinite(height) ? Math.max(1, Math.floor(height)) : 1;
      if (target.width !== pixelWidth || target.height !== pixelHeight) target.setSize(pixelWidth, pixelHeight);
      material.uniforms.uFilm!.value = film;
      setPostResolution(material.uniforms.uResolution!.value as Float32Array, pixelWidth, pixelHeight);
    },
    setCamcorder(on: boolean) { material.uniforms.uCamcorder!.value = on ? 1 : 0; },
    setHeat(value: number) { material.uniforms.uHeat!.value = value; },
    setAnalog(time: number, amount: number, motion: number, fade: number) {
      const data = material.uniforms.uAnalog!.value as Float32Array;
      data[0] = time;
      data[1] = amount;
      data[2] = motion;
      data[3] = fade;
    },
    setSharpness(value: number) {
      material.uniforms.uSharpness!.value = Math.max(-0.12, Math.min(0.18, value));
    },
    render(world: Scene, view: Camera, exposure: number, stress: number, hidden = 0) {
      material.uniforms.uExposure!.value = exposure;
      material.uniforms.uStress!.value = stress;
      material.uniforms.uHide!.value = Math.max(0, Math.min(1, hidden));
      renderer.setRenderTarget(target);
      try {
        renderer.render(world, view);
      } finally {
        renderer.setRenderTarget(null);
      }
      renderer.render(scene, camera);
    },
    dispose() {
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}
