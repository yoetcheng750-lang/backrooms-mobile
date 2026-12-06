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
uniform vec2 uResolution;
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
  vec3 color = fxaa(vUv);
  vec3 average = (texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb +
                  texture2D(tDiffuse, vUv - vec2(px.x, 0.0)).rgb +
                  texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb +
                  texture2D(tDiffuse, vUv - vec2(0.0, px.y)).rgb) * 0.25;
  color += (color - average) * uSharpness;
  vec2 centered = (vUv - 0.5) * vec2(1.15, 1.0);
  float vignette = smoothstep(0.07, 0.52, dot(centered, centered));
  float hideVignette = uHide * smoothstep(0.02, 0.56, dot(centered, centered));
  color *= uExposure * (1.0 - vignette * (uFilm + uStress * 0.08));
  color *= 1.0 - hideVignette * 0.31;
  color *= vec3(1.018, 1.0, 0.965);
  gl_FragColor = vec4(color, 1.0);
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
      uExposure: { value: 1 },
      uStress: { value: 0 },
      uFilm: { value: 0.16 },
      uHide: { value: 0 },
      uSharpness: { value: -0.065 },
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
