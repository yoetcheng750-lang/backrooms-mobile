/** Write pixel dimensions into the shader's two-component Float32Array uniform.
 * Do not use TypedArray#set(value, offset) here: that API's second argument is
 * a destination offset, not a second component.
 */
export function setPostResolution(resolution: Float32Array, width: number, height: number): void {
  if (resolution.length < 2) {
    throw new RangeError('Post-processing resolution requires two components');
  }
  resolution[0] = Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 1;
  resolution[1] = Number.isFinite(height) ? Math.max(1, Math.floor(height)) : 1;
}

