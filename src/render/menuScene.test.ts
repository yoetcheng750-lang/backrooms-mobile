import { describe, expect, it } from 'vitest';
import { menuMotion } from './menuScene';

describe('menu backdrop compositor', () => {
  it('preserves full coverage and motion on mobile, desktop and ultrawide', () => {
    for (const [w, h] of [[789,359],[915,412],[1920,1080],[3440,1440],[359,789],[800,100]] as const) {
      let prev = '';
      let changed = false;
      for (let t = 0; t < 100; t += .137) {
        const m = menuMotion(t,w,h,1536,878);
        for (const x of [-w/2,w/2]) for (const y of [-h/2,h/2]) {
          const dx=x-m.x,dy=y-m.y;
          const rx=Math.cos(m.roll)*dx+Math.sin(m.roll)*dy;
          const ry=-Math.sin(m.roll)*dx+Math.cos(m.roll)*dy;
          expect(Math.abs(rx)).toBeLessThanOrEqual(w*m.scale/2);
          expect(Math.abs(ry)).toBeLessThanOrEqual(h*m.scale/2);
        }
        const state=JSON.stringify(m); if(prev && state!==prev) changed=true; prev=state;
      }
      expect(changed).toBe(true);
    }
  });
});
