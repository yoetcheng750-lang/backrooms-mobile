/** Original-resolution photographic backdrop, transformed by the browser compositor.
 * Avoid drawing the image to a CSS-pixel-sized canvas (blurry on HiDPI Android). */
export interface MenuScene {
  render(dt: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function menuMotion(elapsed: number, w: number, h: number, iw: number, ih: number) {
  const x = Math.sin(elapsed * .42) * .013 + Math.sin(elapsed * 2.7) * .0012;
  const y = Math.cos(elapsed * .31) * .006 + Math.cos(elapsed * 3.1) * .0008;
  const roll = Math.sin(elapsed * .29) * .006;
  const margin = 2 * (Math.abs(x) * w + Math.abs(y) * h + Math.abs(roll) * Math.max(w, h));
  const cover = Math.max(w / iw, h / ih);
  const originalScale = Math.max((w + margin) / iw, (h + margin) / ih) * (1.045 + .008 * Math.sin(elapsed * .17));
  // A cropped object-fit element itself also needs to cover the rotated screen.
  const c = Math.cos(roll), s = Math.abs(Math.sin(roll));
  const required = Math.max((c * (w + 2 * Math.abs(x*w)) + s * (h + 2 * Math.abs(y*h))) / w,
    (s * (w + 2 * Math.abs(x*w)) + c * (h + 2 * Math.abs(y*h))) / h);
  return { x: x*w, y: y*h, roll, scale: Math.max(originalScale / cover, required + .005) };
}

export function createMenuScene(layer: HTMLElement): MenuScene {
  const image = layer.querySelector<HTMLImageElement>('img');
  if (!image) throw new Error('主菜单背景图片缺失');
  let elapsed = 0, w = 0, h = 0;
  let disposed = false;
  function draw(): void {
    if (disposed || w <= 0 || h <= 0 || !image) return;
    const m = menuMotion(elapsed, w, h, image.naturalWidth || 1536, image.naturalHeight || 878);
    image.style.transform = `translate3d(${m.x}px,${m.y}px,0) rotate(${m.roll}rad) scale(${m.scale})`;
  }
  image.addEventListener('load', draw);
  return {
    render(dt) { if (disposed) return; if (Number.isFinite(dt) && dt > 0) elapsed += dt; draw(); },
    resize(width, height) {
      if (disposed || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
      if (w === width && h === height) return;
      w = width; h = height; draw();
    },
    dispose() { disposed = true; image.removeEventListener('load', draw); image.style.removeProperty('transform'); },
  };
}
