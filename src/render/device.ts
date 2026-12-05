import { WebGLRenderer } from 'three';

export function createRenderDevice(canvas: HTMLCanvasElement, context: WebGL2RenderingContext): WebGLRenderer {
  // A new renderer can reuse the canvas's WebGL context after returning to the menu.
  // Clear texture upload flags before Three creates its fallback 3D textures.
  context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, 0);
  context.pixelStorei(context.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
  const renderer = new WebGLRenderer({ canvas, context });
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    const details = [
      gl.getProgramInfoLog(program),
      gl.getShaderInfoLog(vertex),
      gl.getShaderInfoLog(fragment),
    ].filter(Boolean).join('\n');
    throw new Error(`WebGL 着色器编译失败。\n${details}`);
  };
  return renderer;
}
