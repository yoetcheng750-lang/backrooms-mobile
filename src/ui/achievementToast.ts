import { achievementById, type AchievementId } from '../logic/achievements';

/** A single FIFO presenter. Pausing a screen puts an interrupted notice back at the front. */
export function createAchievementToast(box: HTMLElement, name: HTMLElement, note: HTMLElement,
  cue: () => void, onError: (error: unknown) => void = () => {}) {
  const queue: AchievementId[] = [];
  let active: AchievementId | undefined;
  let available = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function clearTimer(): void { if (timer !== undefined) clearTimeout(timer); timer = undefined; }
  function hide(): void { box.classList.remove('show'); box.classList.add('hidden'); }
  function next(): void {
    if (!available || active || !queue.length) return;
    active = queue.shift()!;
    const def = achievementById(active);
    name.textContent = def.name;
    note.textContent = def.note;
    box.classList.remove('hidden', 'show');
    void box.offsetWidth;
    box.classList.add('show');
    // An audio failure must never prevent the visual notice or block the queue.
    try { cue(); } catch (error) { onError(error); }
    timer = setTimeout(() => {
      box.classList.remove('show');
      timer = setTimeout(() => { hide(); active = undefined; timer = undefined; next(); }, 320);
    }, 3200);
  }
  return {
    enqueue(id: AchievementId): void {
      if (id !== active && !queue.includes(id)) queue.push(id);
      next();
    },
    setAvailable(value: boolean): void {
      if (available === value) return;
      available = value;
      if (!value) {
        clearTimer();
        if (active) queue.unshift(active);
        active = undefined;
        hide();
      } else next();
    },
  };
}
