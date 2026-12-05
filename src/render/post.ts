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
varying vec2 vUv;

void main() {
  vec3 color = texture2D(tDiffuse, vUv).rgb;
  vec2 centered = (vUv - 0.5) * vec2(1.15, 1.0);
  float vignette = smoothstep(0.07, 0.52, dot(centered, centered));
  color *= uExposure * (1.0 - vignette * (uFilm + uStress * 0.08));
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
      if (target.width !== width || target.height !== height) target.setSize(width, height);
      material.uniforms.uFilm!.value = film;
    },
    render(world: Scene, view: Camera, exposure: number, stress: number) {
      material.uniforms.uExposure!.value = exposure;
      material.uniforms.uStress!.value = stress;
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
