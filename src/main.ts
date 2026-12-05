import { createInput } from './input/touch';
import { CELL_SIZE_METERS, generate, type MazeGrid } from './logic/maze';
import { createPlayer, stepPlayer, worldToCell, type PlayerState } from './logic/player';
import { createWorld, type WorldRender } from './render/world';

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
let yaw = 0;
let raf = 0;
let last = 0;
let fpsAcc = 0;
let fpsFrames = 0;
let fps = 0;

function resize(): void {
  if (!world) return;
  world.resize(canvas.clientWidth, canvas.clientHeight);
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
  yaw = 0;

  const input = createInput(canvas);
  resize();

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);

  last = performance.now();

  const loop = (now: number): void => {
    raf = requestAnimationFrame(loop);
    if (!world || !player || !grid) return;

    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (!(dt > 0)) return;

    yaw += input.takeYaw();
    stepPlayer(
      grid,
      player,
      { forward: input.state.forward, strafe: input.state.strafe, yaw, sprint: input.state.sprint },
      dt,
    );
    world.render(player, yaw, now / 1000, dt);

    fpsAcc += dt;
    fpsFrames += 1;
    if (fpsAcc >= 0.5) {
      fps = fpsFrames / fpsAcc;
      fpsAcc = 0;
      fpsFrames = 0;
      const cell = worldToCell(player.x, player.z);
      meta.textContent = `${fps.toFixed(0)} fps · 格子 ${cell.x},${cell.y} · seed ${SEED}`;
    }
  };

  raf = requestAnimationFrame(loop);

  // 切后台时停掉渲染循环，回来再续上（省电、省发热）
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (raf === 0) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  });

  tip.textContent = `场景构建 ${buildMs.toFixed(0)}ms · 左半屏摇杆移动，右半屏拖动转头`;
  window.setTimeout(() => {
    tip.textContent = '左半屏摇杆移动，右半屏拖动转头，推到底自动跑';
  }, 4000);
}

function bootstrap(): void {
  const t0 = performance.now();
  grid = generate(SEED, { w: MAP_W, h: MAP_H });
  const genMs = performance.now() - t0;

  let floor = 0;
  for (const cell of grid.cells) if (cell === 1) floor += 1;

  tip.textContent = `Level 0 · ${grid.w}×${grid.h} 格 · 每格 ${CELL_SIZE_METERS} 米 · 可通行 ${floor} 格`;
  meta.textContent = `seed=${SEED} · 生成 ${genMs.toFixed(1)}ms`;
  btn.disabled = false;
  btn.textContent = '进入';
}

btn.addEventListener('click', start);
bootstrap();

// 防止页面滚动/缩放干扰操作
document.addEventListener('gesturestart', (event) => event.preventDefault());
document.addEventListener('dblclick', (event) => event.preventDefault());
