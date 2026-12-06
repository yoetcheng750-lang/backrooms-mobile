import { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { createPostFX } from '../src/render/post';

type SmokeResult = {
  ok: boolean;
  skipped?: boolean;
  webglVersion?: string;
  renderer?: string;
  configuredSize?: [number, number];
  renderedFrame?: boolean;
  error?: string;
};

declare global {
  interface Window {
    __postFxSmokeResult?: SmokeResult;
  }
}

async function runPostFxSmoke(): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;

  const context = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'low-power',
    preserveDrawingBuffer: true,
  });
  if (!context) {
    // 部分宿主（含无 GPU 的容器）无法在真实页面创建 WebGL2 上下文：
    // 记录为跳过，而不是把环境限制误报成代码缺陷。
    window.__postFxSmokeResult = { ok: true, skipped: true, error: 'WebGL 2 context unavailable in this host' };
    document.querySelector('#result')!.textContent = JSON.stringify(window.__postFxSmokeResult);
    return;
  }

  const renderer = new WebGLRenderer({ canvas, context, antialias: false });
  const post = createPostFX(renderer);

  try {
    // This is the regression target: run the real post-processing configure path.
    post.configure(1536, 699, false, 0.12);

    const scene = new Scene();
    const camera = new PerspectiveCamera(60, 320 / 180, 0.1, 100);
    camera.position.z = 3;
    post.render(scene, camera, 1, 0, 0);
    context.finish();

    const glError = context.getError();
    if (glError !== context.NO_ERROR) {
      throw new Error(`WebGL error after post-processing render: 0x${glError.toString(16)}`);
    }

    window.__postFxSmokeResult = {
      ok: true,
      webglVersion: String(context.getParameter(context.VERSION)),
      renderer: String(context.getParameter(context.RENDERER)),
      configuredSize: [1536, 699],
      renderedFrame: true,
    };
    document.querySelector('#result')!.textContent = JSON.stringify(window.__postFxSmokeResult);
  } finally {
    post.dispose();
    renderer.dispose();
  }
}

void runPostFxSmoke().catch((error: unknown) => {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  window.__postFxSmokeResult = { ok: false, error: message };
  const output = document.querySelector('#result');
  if (output) output.textContent = JSON.stringify(window.__postFxSmokeResult);
  console.error(message);
});
