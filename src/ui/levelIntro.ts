/** New Level 0 archive only. Never infer newness from an old save's position. */
export function shouldPlayLevelIntro(newArchive: boolean, levelId: string | undefined, continuingRun: boolean): boolean {
  return newArchive && levelId === 'level-0' && !continuingRun;
}

const STALL_MS = 6000;
const FADE_MS = 220;

/** Own the one media element and all listeners/timers for each playback. The loading
 * screen remains underneath, so failure/skip never bypasses resource readiness. */
export function createLevelIntro(layer: HTMLElement, video: HTMLVideoElement, poster: HTMLImageElement, skip: HTMLElement) {
  const source = new URL('intro/level0-arrival.mp4', document.baseURI).href;
  const still = new URL('intro/level0-arrival.png', document.baseURI).href;
  let primed = false;
  let active: Promise<void> | undefined;
  let cancelActive: (() => void) | undefined;

  function prime(): void {
    if (primed || active) return;
    primed = true;
    layer.classList.remove('hidden');
    layer.classList.add('is-prewarming');
    poster.src = still;
    video.poster = still;
    video.preload = 'auto';
    video.src = source;
    video.load();
  }

  function unload(): void {
    layer.classList.add('hidden');
    layer.classList.remove('is-prewarming', 'is-out', 'has-frame');
    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
    if (!primed) return;
    primed = false;
    video.pause();
    video.removeAttribute('src');
    video.load();
    // Keep the small, lossless first-frame image in browser cache for another new archive.
  }

  function play(signal: AbortSignal, volume: number): Promise<void> {
    if (active) return active;
    if (signal.aborted) { unload(); return Promise.resolve(); }
    prime();
    // A failed background prefetch gets one fresh attempt on the actual user gesture.
    if (video.error) { video.load(); }
    layer.classList.remove('hidden', 'is-prewarming', 'is-out', 'has-frame');
    layer.inert = false;
    layer.setAttribute('aria-hidden', 'false');
    skip.focus({ preventScroll: true });
    // Some mobile WebViews reject changing media volume. Do not abort the session.
    const safeVolume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1;
    video.muted = safeVolume === 0;
    try { video.volume = safeVolume; } catch { /* platform volume control */ }
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let resolve!: () => void;
    const result = new Promise<void>(done => { resolve = done; });
    active = result;
    let finished = false;
    let settled = false;
    let fadeTimer = 0;
    let timer = 0;
    let lastTime = video.currentTime;
    let lastAdvance = performance.now();
    let frameRequest: number | undefined;
    let playGeneration = 0;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(fadeTimer);
      signal.removeEventListener('abort', abort);
      active = undefined; cancelActive = undefined;
      unload();
      resolve();
    };
    function finish(immediate = false): void {
      if (finished) { if (immediate) settle(); return; }
      finished = true; playGeneration++;
      window.clearInterval(timer);
      listeners.abort();
      if (frameRequest !== undefined) video.cancelVideoFrameCallback?.(frameRequest);
      video.pause();
      if (immediate || document.hidden) settle();
      else { layer.classList.add('is-out'); fadeTimer = window.setTimeout(settle, FADE_MS); }
    }
    function abort(): void { finish(true); }
    cancelActive = abort;
    signal.addEventListener('abort', abort, { once: true });
    const revealFrame = (): void => { if (!finished && !video.paused && video.currentTime > 0) layer.classList.add('has-frame'); };
    if (typeof video.requestVideoFrameCallback === 'function') frameRequest = video.requestVideoFrameCallback(revealFrame);
    const attemptPlay = (): void => {
      if (finished || document.hidden) return;
      const generation = ++playGeneration;
      lastAdvance = performance.now();
      void video.play().catch(error => {
        if (finished || generation !== playGeneration || document.hidden) return;
        // Android may deny audible autoplay after a background/resume transition.
        if (error?.name === 'NotAllowedError' && !video.muted) {
          video.muted = true;
          attemptPlay();
        } else finish();
      });
    };
    video.addEventListener('ended', () => finish(), options);
    video.addEventListener('error', () => finish(), options);
    skip.addEventListener('click', () => finish(), options);
    layer.addEventListener('contextmenu', event => event.preventDefault(), options);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { playGeneration++; video.pause(); }
      else attemptPlay();
    }, options);
    timer = window.setInterval(() => {
      if (finished || document.hidden) return;
      const now = performance.now();
      if (video.currentTime > lastTime + .005) {
        lastTime = video.currentTime; lastAdvance = now;
        // Fallback for devices that never issue the video-frame callback.
        if (lastTime > .12 && video.readyState >= 2) revealFrame();
      }
      if (video.ended || now - lastAdvance > STALL_MS) finish();
    }, 30);
    attemptPlay();
    return result;
  }

  return { prime, play, release(): void { if (cancelActive) cancelActive(); else unload(); } };
}
