import { createAudio } from './audio/rig';
import { createInput } from './input/touch';
import { createEntity, stepEntity } from './logic/entity';
import { CELL_SIZE_METERS, generate, type GridPoint, type MazeGrid } from './logic/maze';
import { createPlayer, stepPlayer } from './logic/player';
import { createWorld, type WorldRender } from './render/world';

const params = new URLSearchParams(location.search);

function readInteger(
  key: string,
  fallback: number,
  min = Number.MIN_SAFE_INTEGER,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const raw = params.get(key)?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
}

const SEED = readInteger('seed', 20261205);
const MAP_W = readInteger('w', 44, 16, 80);
const MAP_H = readInteger('h', 58, 16, 80);

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const menu = document.querySelector<HTMLElement>('#menu')!;
const credits = document.querySelector<HTMLElement>('#credits')!;
const hud = document.querySelector<HTMLElement>('#hud')!;
const hudFps = document.querySelector<HTMLElement>('#hudFps')!;
const hudState = document.querySelector<HTMLElement>('#hudState')!;
const tip = document.querySelector<HTMLElement>('#bootTip')!;
const meta = document.querySelector<HTMLElement>('#meta')!;
const errorBox = document.querySelector<HTMLElement>('#err')!;

let grid: MazeGrid | null = null;
let running = false;
let stopCurrent: (() => void) | null = null;

function showError(stage: string, error: unknown): void {
  showMenuScreen(stage, '重新加载', '画面无法启动。下面这行是具体原因。');
  errorBox.textContent = error instanceof Error ? error.message : String(error);
  errorBox.classList.add('show');
}

function showMenuScreen(heading: string, buttonText: string, tipText: string): void {
  menu.classList.remove('hidden');
  credits.classList.add('hidden');
  hud.classList.add('hidden');
  document.getElementById('controls')?.classList.add('hidden');
  const title = menu.querySelector('h1')!;
  const first = menu.querySelector<HTMLButtonElement>('[data-action="start"]')!;
  title.textContent = heading;
  first.textContent = buttonText;
  tip.textContent = tipText;
}

/** 找一个离出生点至少 8 格的可通行格 */
function pickEntitySpawn(map: MazeGrid): GridPoint {
  const spawn = map.spawn;
  for (let ring = 8; ring <= 24; ring += 1) {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const angle = (attempt / 40) * Math.PI * 2 + ring;
      const gx = Math.round(spawn.x + Math.cos(angle) * ring);
      const gy = Math.round(spawn.y + Math.sin(angle) * ring);
      if (gx <= 0 || gy <= 0 || gx >= map.w - 1 || gy >= map.h - 1) continue;
      if (map.cells[gy * map.w + gx] === 1) return { x: gx, y: gy };
    }
  }
  return { x: 1, y: 1 };
}

function labelOf(mode: string): string {
  switch (mode) {
    case 'chase':
      return '在追你';
    case 'investigate':
      return '在靠近';
    case 'grab':
      return '抓到你';
    default:
      return '在游荡';
  }
}

function begin(): void {
  if (!grid || running) return;
  running = true;

  menu.classList.add('hidden');
  credits.classList.add('hidden');
  errorBox.classList.remove('show');
  errorBox.textContent = '';

  const player = createPlayer(grid);
  const entity = createEntity(grid, pickEntitySpawn(grid), SEED);
  let initializedWorld: WorldRender | undefined;

  try {
    initializedWorld = createWorld(canvas, grid);
    initializedWorld.render(player, 0, entity, 0);
  } catch (error) {
    initializedWorld?.dispose();
    running = false;
    showError('场景启动失败', error);
    return;
  }

  const world = initializedWorld;
  const input = createInput(canvas);
  const audio = createAudio();
  void audio.start().catch((error: unknown) => {
    console.warn('音频启动失败，本次静音运行。', error);
  });

  hud.classList.remove('hidden');
  document.getElementById('controls')?.classList.remove('hidden');
  stopCurrent = () => {
    stop();
    document.getElementById('controls')?.classList.add('hidden');
  };

  const startedAt = performance.now();
  let last = startedAt;
  let raf = 0;
  let yaw = 0;
  let hudElapsed = 0;
  let hudFrames = 0;

  function resize(): void {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w > 0 && h > 0) world.resize(w, h);
  }

  function visibilityChanged(): void {
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    } else if (raf === 0) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  }

  function stop(): void {
    stopCurrent = null;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', visibilityChanged);
    canvas.removeEventListener('webglcontextlost', contextLost);
    input.dispose();
    audio.dispose();
    world.dispose();
    running = false;
  }

  function contextLost(): void {
    stop();
    showError('图形连接中断', new Error('WebGL 2 已断开，请重新加载以恢复画面。'));
  }

  function loop(now: number): void {
    raf = 0;
    const frameTime = (now - last) / 1000;
    last = now;

    try {
      if (frameTime > 0) {
        const dt = Math.min(frameTime, 0.1);
        yaw += input.takeYaw();
        const result = stepPlayer(grid!, player, {
          forward: input.state.forward,
          strafe: input.state.strafe,
          yaw,
          sprint: input.state.sprint,
        }, dt);

        const loudness = result.speed < 0.3 ? 0 : Math.min(1, result.speed / 3.2);
        const info = stepEntity(grid!, entity, player, loudness, dt);
        const dist = Math.hypot(entity.x - player.x, entity.z - player.z);
        const stress = Math.max(0, Math.min(1, 1 - dist / 22));

        world.render(player, yaw, entity, dt);
        audio.update(dt, { speed: result.speed, stress, mode: entity.mode });

        if (info.grabbed) {
          stop();
          document.getElementById('controls')?.classList.add('hidden');
          const seconds = Math.floor((now - startedAt) / 1000);
          showMenuScreen('它找到你了', '再来一次', `你在这一层待了 ${seconds} 秒。`);
          const again = menu.querySelector<HTMLButtonElement>('[data-action="start"]')!;
          again.onclick = () => location.reload();
          return;
        }

        hudElapsed += frameTime;
        hudFrames += 1;
        if (hudElapsed >= 0.4) {
          hudFps.textContent = `${(hudFrames / hudElapsed).toFixed(0)} fps`;
          hudState.textContent = `它 ${Math.round(dist)}m · ${labelOf(entity.mode)}`;
          hudElapsed = 0;
          hudFrames = 0;
        }
      }
      raf = requestAnimationFrame(loop);
    } catch (error) {
      stop();
      showError('运行中断', error);
    }
  }

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', visibilityChanged);
  canvas.addEventListener('webglcontextlost', contextLost);
  const wakeAudio = (): void => {
    void audio.start().catch(() => {});
  };
  canvas.addEventListener('pointerdown', wakeAudio, { once: true });
  resize();
  raf = requestAnimationFrame(loop);
}

// ---- 退出按钮 ----
document.getElementById('btnQuit')?.addEventListener('click', () => {
  if (stopCurrent) {
    stopCurrent();
    showMenuScreen('后 室', '继续游戏', '刚才那一层还在。');
  }
});

// ---- 菜单交互 ----
function bindMenu(): void {
  document.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'start') {
      if (running) return;
      begin();
    } else if (action === 'credits') {
      menu.classList.add('hidden');
      credits.classList.remove('hidden');
    } else if (action === 'back') {
      credits.classList.add('hidden');
      menu.classList.remove('hidden');
    } else if (action === 'quit') {
      const cap = (window as unknown as { Capacitor?: { Plugins?: { App?: { exitApp?: () => void } } } }).Capacitor;
      if (cap?.Plugins?.App?.exitApp) cap.Plugins.App.exitApp();
      else tip.textContent = '按手机返回键即可退出。';
    }
  });

  // 键盘：上下选择 + 回车
  window.addEventListener('keydown', (event) => {
    if (running) return;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('#menuItems button:not(:disabled)'),
    );
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);

    if (event.code === 'ArrowDown' || event.code === 'KeyS') {
      event.preventDefault();
      items[(index + 1 + items.length) % items.length]!.focus();
    } else if (event.code === 'ArrowUp' || event.code === 'KeyW') {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length]!.focus();
    } else if (event.code === 'Enter' || event.code === 'Space') {
      const active = document.activeElement as HTMLButtonElement | null;
      if (active && items.includes(active)) {
        event.preventDefault();
        active.click();
      }
    }
  });
}

function bootstrap(): void {
  const t0 = performance.now();
  grid = generate(SEED, { w: MAP_W, h: MAP_H });
  const genMs = performance.now() - t0;

  let floor = 0;
  for (const cell of grid.cells) if (cell === 1) floor += 1;

  tip.textContent = '左半屏摇杆移动，右半屏拖动转头，推到底自动跑。别让它看见你。';
  meta.textContent = `${grid.w}×${grid.h} 格 · 每格 ${CELL_SIZE_METERS} 米 · ${floor} 格可走 · ${genMs.toFixed(1)}ms`;
}

try {
  bootstrap();
  bindMenu();
} catch (error) {
  showError('地图生成失败', error);
}
