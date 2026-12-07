/** The original intro is static artwork with a fade; avoid native WebView video controls entirely. */
export function playStartup(layer: HTMLElement | null, onFinished: () => void): void {
  if (!layer) { onFinished(); return; }
  let done = false;
  let timer: ReturnType<typeof setTimeout>;
  const finish = (): void => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    layer.removeEventListener('pointerdown', finish);
    layer.classList.add('is-out');
    // Keep pointer input blocked during the brief fade, then remove the layer.
    setTimeout(() => { layer.remove(); onFinished(); }, 460);
  };
  layer.addEventListener('pointerdown', finish, { once: true });
  timer = setTimeout(finish, 2340);
}
