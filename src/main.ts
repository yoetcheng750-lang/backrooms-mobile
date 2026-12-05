import { createAudio } from './audio/rig';
import { createInput } from './input/touch';
import { createEntity, stepEntity } from './logic/entity';
import { CELL_SIZE_METERS, generate, type GridPoint, type MazeGrid } from './logic/maze';
import { createPlayer, stepPlayer } from './logic/player';
import { createWorld, type WorldRender } from './render/world';

const params = new URLSearchParams(location.search);
const SEED = readInteger('seed', 20261205);
// 场景按整图提交实例，限制尺寸以保住最差情况下的三角面预算。
const MAP_W = readInteger('w', 44, 16, 80);
const MAP_H = readInteger('h', 58, 16, 80);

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

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const boot = document.querySelector('#boot')!;
const title = boot.querySelector('h1')!;
const tip = document.querySelector('#bootTip')!;
const meta = document.querySelector('#meta')!;
const hud = document.querySelector('#hud')!;
const hudFps = document.querySelector('#hudFps')!;
const hudState = document.querySelector('#hudState')!;
const btn = document.querySelector<HTMLButtonElement>('#btnEnter')!;
const errorBox = document.querySelector('#err')!;

function showMenu(heading: string, description: string, button: string): void {
  boot.classList.remove('hidden');
  title.textContent = heading;
  tip.textContent = description;
  meta.textContent = `seed=${SEED}`;
  btn.textContent = button;
  btn.disabled = false;
  btn.onclick = () => location.reload();
}

function showError(stage: string, error: unknown): void {
  showMenu(stage, '可重新加载游戏。若问题持续，请记录下方错误。', '重新加载');
  errorBox.textContent = error instanceof Error ? error.message : String(error);
  errorBox.classList.add('show');
}

/** 找一个离出生点至少 8 格的可通行格。 */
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

function start(grid: MazeGrid): void {
  btn.disabled = true;
  btn.textContent = '…';

  const player = createPlayer(grid);
  const entity = createEntity(grid, pickEntitySpawn(grid), SEED);
  let initializedWorld: WorldRender | undefined;

  try {
    initializedWorld = createWorld(canvas, grid);
    initializedWorld.render(player, 0, entity, 0);
  } catch (error) {
    initializedWorld?.dispose();
    showError('场景启动失败', error);
    return;
  }

  const world = initializedWorld;
  const input = createInput(canvas);
  const audio = createAudio();
  void audio.start().catch((error: unknown) => {
    console.warn('音频启动失败，本次将静音运行。', error);
  });
  boot.classList.add('hidden');
  hud.classList.remove('hidden');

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
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', visibilityChanged);
    canvas.removeEventListener('webglcontextlost', contextLost);
    input.dispose();
    audio.dispose();
    world.dispose();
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
        const result = stepPlayer(grid, player, {
          forward: input.state.forward,
          strafe: input.state.strafe,
          yaw,
          sprint: input.state.sprint,
        }, dt);

        const loudness = result.speed < 0.3 ? 0 : Math.min(1, result.speed / 3.2);
        const info = stepEntity(grid, entity, player, loudness, dt);
        const dist = Math.hypot(entity.x - player.x, entity.z - player.z);
        const stress = Math.max(0, Math.min(1, 1 - dist / 22));

        world.render(player, yaw, entity, dt);
        audio.update(dt, { speed: result.speed, stress, mode: entity.mode });

        if (info.grabbed) {
          stop();
          const seconds = Math.floor((now - startedAt) / 1000);
          showMenu('它找到你了', `你在这层待了 ${seconds} 秒。`, '再来');
          return;
        }

        hudElapsed += frameTime;
        hudFrames += 1;
        if (hudElapsed >= 0.4) {
          const fps = (hudFrames / hudElapsed).toFixed(0);
          hudFps.textContent = `${fps} fps`;
          hudState.textContent = `它 ${Math.round(dist)}m · ${labelOf(entity.mode)}`;
          hudElapsed = 0;
          hudFrames = 0;
        }
      }
      raf = requestAnimationFrame(loop);
    } catch (error) {
      stop();
      showError('游戏运行中断', error);
    }
  }

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', visibilityChanged);
  canvas.addEventListener('webglcontextlost', contextLost);
  visibilityChanged();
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

function bootstrap(): void {
  const t0 = performance.now();
  const grid = generate(SEED, { w: MAP_W, h: MAP_H });
  const genMs = performance.now() - t0;

  const floor = grid.cells.reduce((count, cell) => count + Number(cell === 1), 0);
  const exit = grid.exits[0]!;
  tip.textContent = `Level 0 · ${grid.w}×${grid.h} 格 · 每格 ${CELL_SIZE_METERS} 米 · 可通行 ${floor} 格`;
  meta.textContent = `seed=${SEED} · 生成 ${genMs.toFixed(1)}ms · 出口在 (${exit.x},${exit.y})`;
  btn.onclick = () => {
    try {
      start(grid);
    } catch (error) {
      showError('场景启动失败', error);
    }
  };
  btn.disabled = false;
}

try {
  bootstrap();
} catch (error) {
  showError('地图加载失败', error);
}

document.addEventListener('gesturestart', (event) => event.preventDefault());
document.addEventListener('dblclick', (event) => event.preventDefault());
