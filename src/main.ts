import { createAudio } from './audio/rig';
import { createInput } from './input/touch';
import { createEntity, stepEntity, type EntityState } from './logic/entity';
import { CELL_SIZE_METERS, generate, type GridPoint, type MazeGrid } from './logic/maze';
import { createPlayer, stepPlayer, worldToCell, type PlayerState } from './logic/player';
import { createWorld, type WorldRender } from './render/world';

/** 出任何运行时错误都直接显示在页面上，避免白屏没法查 */
function showFatal(message: string): void {
  const el = document.getElementById('err');
  if (!el) return;
  el.textContent += `${message}\n`;
  el.classList.add('show');
}

window.addEventListener('error', (event) => {
  showFatal(`${event.message} @ ${event.filename}:${event.lineno}:${event.colno}`);
});
window.addEventListener('unhandledrejection', (event) => {
  showFatal(`Promise: ${String(event.reason)}`);
});

const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed') ?? 20261205) | 0;
const MAP_W = Number(params.get('w') ?? 44) | 0;
const MAP_H = Number(params.get('h') ?? 58) | 0;

const canvas = document.getElementById('view') as HTMLCanvasElement;
const boot = document.getElementById('boot')!;
const tip = document.getElementById('bootTip')!;
const meta = document.getElementById('meta')!;
const btn = document.getElementById('btnEnter') as HTMLButtonElement;

let grid: MazeGrid | null = null;
let world: WorldRender | null = null;
let player: PlayerState | null = null;
let entity: EntityState | null = null;
let input: ReturnType<typeof createInput> | null = null;
let audio: ReturnType<typeof createAudio> | null = null;

let yaw = 0;
let raf = 0;
let last = 0;
let fpsAcc = 0;
let fpsFrames = 0;
let fps = 0;
let caught = false;

function resize(): void {
  if (!world) return;
  world.resize(canvas.clientWidth, canvas.clientHeight);
}

/** 找一个离出生点 8~22 格的可通行格，把实体丢过去 */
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

function gameOver(): void {
  if (caught) return;
  caught = true;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;

  boot.classList.remove('hidden');
  boot.querySelector('h1')!.textContent = '它找到你了';
  tip.textContent = '你在这层待了 ' + Math.floor(performance.now() / 1000) + ' 秒。';
  meta.textContent = `seed=${SEED}`;
  btn.textContent = '再来';
  btn.disabled = false;
  btn.onclick = () => location.reload();
}

function start(): void {
  if (!grid) return;

  btn.disabled = true;
  btn.textContent = '…';
  boot.classList.add('hidden');

  const t0 = performance.now();
  world = createWorld(canvas, grid);
  const buildMs = performance.now() - t0;

  player = createPlayer(grid);
  entity = createEntity(grid, pickEntitySpawn(grid), SEED);
  yaw = 0;
  caught = false;

  input = createInput(canvas);
  audio = createAudio();
  void audio.start();

  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);

  last = performance.now();
  let hudTimer = 0;

  const loop = (now: number): void => {
    raf = requestAnimationFrame(loop);
    if (!world || !player || !grid || !entity || !input) return;

    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (!(dt > 0)) return;

    yaw += input.takeYaw();

    const move = {
      forward: input.state.forward,
      strafe: input.state.strafe,
      yaw,
      sprint: input.state.sprint,
    };
    const result = stepPlayer(grid, player, move, dt);

    // 跑动响、走路轻、站着没声
    const loudness = result.speed < 0.3 ? 0 : Math.min(1, result.speed / 3.2);
    const info = stepEntity(grid, entity, player, loudness, dt);

    const dist = Math.hypot(entity.x - player.x, entity.z - player.z);
    const stress = Math.max(0, Math.min(1, 1 - dist / 22));

    world.render(player, yaw, { x: entity.x, z: entity.z, yaw: entity.yaw, mode: entity.mode }, dt);
    audio?.update(dt, { speed: result.speed, stress, mode: entity.mode });

    if (info.grabbed) {
      gameOver();
      return;
    }

    fpsAcc += dt;
    fpsFrames += 1;
    hudTimer += dt;
    if (hudTimer >= 0.4) {
      fps = fpsFrames / fpsAcc;
      fpsAcc = 0;
      fpsFrames = 0;
      hudTimer = 0;
      const cell = worldToCell(player.x, player.z);
      meta.textContent =
        `${fps.toFixed(0)} fps · 格子 ${cell.x},${cell.y} · 它 ${Math.round(dist)}m ${labelOf(entity.mode)}`;
    }
  };

  raf = requestAnimationFrame(loop);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (raf === 0 && !caught) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  });

  tip.textContent = `场景构建 ${buildMs.toFixed(0)}ms · 左半屏摇杆，右半屏转头`;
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
  grid = generate(SEED, { w: MAP_W, h: MAP_H });
  const genMs = performance.now() - t0;

  let floor = 0;
  for (const cell of grid.cells) if (cell === 1) floor += 1;

  const exit = grid.exits[0]!;
  tip.textContent = `Level 0 · ${grid.w}×${grid.h} 格 · 每格 ${CELL_SIZE_METERS} 米 · 可通行 ${floor} 格`;
  meta.textContent = `seed=${SEED} · 生成 ${genMs.toFixed(1)}ms · 出口在 (${exit.x},${exit.y})`;
  btn.disabled = false;
  btn.textContent = '进入';
}

btn.addEventListener('click', start);
bootstrap();

document.addEventListener('gesturestart', (event) => event.preventDefault());
document.addEventListener('dblclick', (event) => event.preventDefault());
