import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { WebGLRenderer } from 'three';
import { createPostFX } from './post';
import { setPostResolution } from './postResolution';

describe('post-processing resolution uniform', () => {
  it('does not call TypedArray#set on the uResolution uniform', () => {
    const source = readFileSync(new URL('./post.ts', import.meta.url), 'utf8');

    expect(source).toContain('setPostResolution(');
    expect(source).not.toMatch(/uResolution[\s\S]{0,180}?\.set\s*\(/);
  });

  it('writes width and height as two components, not as a TypedArray#set offset', () => {
    const resolution = new Float32Array([1, 1]);

    setPostResolution(resolution, 1536, 699);

    expect(Array.from(resolution)).toEqual([1536, 699]);
  });

  it('clamps invalid or sub-pixel dimensions to a safe positive size', () => {
    const resolution = new Float32Array([0, 0]);

    setPostResolution(resolution, Number.NaN, 0.4);

    expect(Array.from(resolution)).toEqual([1, 1]);
  });

  it('rejects an undersized shader uniform', () => {
    expect(() => setPostResolution(new Float32Array([1]), 800, 600)).toThrow(RangeError);
  });
});


describe('post-processing WebGL configuration', () => {
  it('runs configure with non-square dimensions and checks the HDR capability path', () => {
    const hasExtension = vi.fn(() => false);
    const renderer = {
      extensions: { has: hasExtension },
    } as unknown as WebGLRenderer;
    const post = createPostFX(renderer);

    try {
      expect(() => post.configure(1536, 699, true, 0.12)).not.toThrow();
      expect(hasExtension).toHaveBeenCalledWith('EXT_color_buffer_float');
    } finally {
      post.dispose();
    }
  });
});
