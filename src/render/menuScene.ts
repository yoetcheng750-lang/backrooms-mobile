/** Static photographic menu backdrop with the original slow handheld motion. */
export interface MenuScene {
  render(dt: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function createMenuScene(canvas: HTMLCanvasElement): MenuScene {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('主菜单背景无法初始化');
  const image = new Image();
  let elapsed = 0;
  let disposed = false;
  function draw(): void {
    if (disposed || !ctx) return;
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = '#0a0805';
    ctx.fillRect(0, 0, w, h);
    if (!image.complete || !image.naturalWidth) return;
    const x = Math.sin(elapsed * .42) * .013 + Math.sin(elapsed * 2.7) * .0012;
    const y = Math.cos(elapsed * .31) * .006 + Math.cos(elapsed * 3.1) * .0008;
    const roll = Math.sin(elapsed * .29) * .006;
    // Overscan covers translation and rotation even on unusually wide screens.
    const margin = 2 * (Math.abs(x) * w + Math.abs(y) * h + Math.abs(roll) * Math.max(w,h));
    const scale = Math.max((w + margin) / image.naturalWidth, (h + margin) / image.naturalHeight) * (1.045 + .008 * Math.sin(elapsed * .17));
    const iw = image.naturalWidth * scale, ih = image.naturalHeight * scale;
    ctx.save();
    ctx.translate(w / 2 + x * w, h / 2 + y * h);
    ctx.rotate(roll);
    ctx.drawImage(image, -iw / 2, -ih / 2, iw, ih);
    ctx.restore();
  }
  image.onload = draw;
  image.src = new URL('menu/background.webp', document.baseURI).href;
  return {
    render(dt) { if (Number.isFinite(dt) && dt > 0) elapsed += dt; draw(); },
    resize(width, height) {
      if (!(width > 0 && height > 0)) return;
      const scale = Math.min(1, 1080 / height, 2560 / width);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      draw();
    },
    dispose() { disposed = true; image.onload = null; },
  };
}
