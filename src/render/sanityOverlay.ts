import { SMILER_CROP, SMILER_SOURCE } from './smilerArt';

export const LOW_SANITY_THRESHOLD = 0.25;

// Keep flashes away from the HUD edges and the centre of interaction.
const POSITIONS = [
  [0.35, 0.36], [0.69, 0.56], [0.48, 0.28], [0.58, 0.68],
  [0.29, 0.61], [0.67, 0.33], [0.44, 0.53],
] as const;
const CYCLE = 1.55;
const FLASH_DURATION = 0.49;

export function createSanityOverlay(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const artwork = new Image();
  artwork.src = SMILER_SOURCE;
  let elapsed = 0;

  function hide(): void {
    canvas.hidden = true;
    delete canvas.dataset.flash;
    elapsed = 0;
  }

  return {
    render(sanity: number, dt: number, collapse = 0) {
      if (sanity > LOW_SANITY_THRESHOLD || !ctx || !artwork.naturalWidth) {
        if (!canvas.hidden) hide();
        return;
      }

      canvas.hidden = false;
      canvas.style.opacity = collapse > 0 ? String(Math.min(1, .68 + collapse * .32)) : '';
      const cycle = Math.floor(elapsed / CYCLE);
      const time = elapsed % CYCLE;
      elapsed += dt;
      const reduced = reducedMotion.matches;
      if (!reduced && collapse < .15 && time >= FLASH_DURATION) {
        if (canvas.dataset.flash !== undefined) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          delete canvas.dataset.flash;
        }
        return;
      }

      const width = Math.max(1, Math.min(960, canvas.clientWidth));
      const height = Math.max(1, Math.round(canvas.clientHeight * width / Math.max(1, canvas.clientWidth)));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.clearRect(0, 0, width, height);
      const severity = 1 - sanity / LOW_SANITY_THRESHOLD;
      const place = reduced ? 6 : cycle % POSITIONS.length;
      const [x, y] = POSITIONS[place]!;
      const envelope = reduced ? 0.5 : Math.max(collapse * .58, Math.max(0, Math.min(1, time / 0.13, (FLASH_DURATION - time) / 0.19)));
      const size = Math.min(width * 0.23, height * (0.41 + severity * 0.08));
      const faceHeight = size * SMILER_CROP.height / SMILER_CROP.width;
      ctx.globalAlpha = (0.55 + severity * 0.42) * envelope;
      ctx.drawImage(artwork, SMILER_CROP.x, SMILER_CROP.y, SMILER_CROP.width, SMILER_CROP.height,
        width * x - size / 2, height * y - faceHeight / 2, size, faceHeight);
      const copies = reduced ? Math.ceil(collapse * 2) : Math.floor(collapse * 11);
      for (let index=0; index<copies; index+=1) {
        const px = ((index * .382 + cycle * .115) % 1) * .85 + .06;
        const py = ((index * .73 + .23) % 1) * .78 + .10;
        const w = size * (.40 + (index % 3) * .19);
        ctx.globalAlpha = collapse * (.24 + (index % 4) * .14);
        ctx.drawImage(artwork, SMILER_CROP.x, SMILER_CROP.y, SMILER_CROP.width, SMILER_CROP.height,
          width*px-w/2, height*py-w*.4,w,w*SMILER_CROP.height/SMILER_CROP.width);
      }
      if (envelope > 0) canvas.dataset.flash = String(place);
    },
    hide,
  };
}
