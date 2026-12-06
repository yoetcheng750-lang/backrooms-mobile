import { GRAB_DURATION } from './grab';

const CAPTURE_INTERVAL = 0.115;
const MAX_FRAMES = Math.ceil(GRAB_DURATION / CAPTURE_INTERVAL) + 2;

interface Frame {
  time: number;
  image: HTMLCanvasElement;
}

export function createDeathTape(source: HTMLCanvasElement) {
  const frames: Frame[] = [];
  let frameTime = -Infinity;

  /** frames 与 frameTime 必须一起清：只清 frames 会让下一次死亡的采样节流一直命中。 */
  function reset(): void {
    frames.length = 0;
    frameTime = -Infinity;
  }

  return {
    /** 开始一次新的处决：清掉上一局的帧与节流时间。
     *  freeze/disposer 里虽然也清，但如果这一局在播录像之前就被打断
     *  （切后台、退出、WebGL context 丢失），残留帧会让下一局采不满、
     *  播出来还是上一局的画面。所以进处决时也要清一次。 */
    reset,
    capture(time: number, final = false): void {
      if ((!final && time - frameTime < CAPTURE_INTERVAL) || frames.length >= MAX_FRAMES) return;
      if (!source.width || !source.height) return;
      const image = document.createElement('canvas');
      const scale = Math.min(1, 400 / source.width, 270 / source.height);
      image.width = Math.max(1, Math.round(source.width * scale));
      image.height = Math.max(1, Math.round(source.height * scale));
      const ctx = image.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(source, 0, 0, image.width, image.height);
      frames.push({ time, image });
      frameTime = time;
    },

    play(target: HTMLCanvasElement, mode: HTMLElement): () => void {
      const first = frames[0];
      const ctx = target.getContext('2d');
      if (!first || !ctx) return () => {};

      target.width = first.image.width;
      target.height = first.image.height;
      let handle = 0;
      let index = 0;
      const startedAt = performance.now();
      mode.textContent = '▶ PLAY';
      target.parentElement?.classList.remove('ended');

      function draw(frame: Frame): void {
        ctx!.drawImage(frame.image, 0, 0, target.width, target.height);
      }

      function freeze(): void {
        draw(frames.at(-1)!);
        mode.textContent = 'Ⅱ PAUSE';
        target.parentElement?.classList.add('ended');
        reset();
      }

      function tick(now: number): void {
        const elapsed = (now - startedAt) / 1000;
        while (index + 1 < frames.length && frames[index + 1]!.time - first!.time <= elapsed) index += 1;
        if (index === frames.length - 1) {
          freeze();
          return;
        }
        draw(frames[index]!);
        handle = requestAnimationFrame(tick);
      }

      if (matchMedia('(prefers-reduced-motion: reduce)').matches) freeze();
      else {
        draw(first);
        handle = requestAnimationFrame(tick);
      }

      return () => {
        cancelAnimationFrame(handle);
        reset();
        target.width = target.height = 1;
      };
    },
  };
}
