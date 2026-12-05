import { createAudio } from './audio/rig';
import { createInput } from './input/touch';
import { createEntity, stepEntity } from './logic/entity';
import { CELL_SIZE_METERS, generate, type GridPoint, type MazeGrid } from './logic/maze';
import { createPlayer, stepPlayer } from './logic/player';
import { createMusic, type MusicPlayer } from './audio/music';
import { createAmbient, type Ambient } from './audio/samples';
import { createSfx, type Sfx } from './audio/sfx';
import { createMenuScene, type MenuScene } from './render/menuScene';
import { WebGLRenderer } from 'three';
import { bakeLibrary, estimateTextureMemory, type BakedLibrary } from './render/bakeTextures';
import { InteractRegistry, type Interactable } from './logic/interact';
import {
  addItem, createInventory, createTorch, cycleSlot,
  ITEMS, type InventoryState, type TorchState,
} from './logic/inventory';
import { createLevel0, validateLevel } from './logic/level';
import { QuestLog } from './logic/quest';
import { createWorld, QUALITY_PRESETS, type QualityLevel, type WorldRender } from './render/world';

const params = new URLSearchParams(location.search);

interface Settings {
  quality: QualityLevel;
  sensitivity: number; // 0.3 ~ 2.0
  volume: number; // 0 ~ 1
}

const SETTINGS_KEY = 'backrooms.settings.v1';

/** 烘焙分辨率：低档 512，中 1024，高 2048 */
const BAKE_SIZE: Record<QualityLevel, number> = { low: 512, medium: 1024, high: 2048 };

function loadSettings(): Settings {
  const fallback: Settings = { quality: 'medium', sensitivity: 1, volume: 0.85 };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const quality: QualityLevel =
      parsed.quality === 'low' || parsed.quality === 'high' || parsed.quality === 'medium'
        ? parsed.quality
        : fallback.quality;
    return {
      quality,
      sensitivity: typeof parsed.sensitivity === 'number' ? parsed.sensitivity : fallback.sensitivity,
      volume: typeof parsed.volume === 'number' ? parsed.volume : fallback.volume,
    };
  } catch {
    return fallback;
  }
}

const settings = loadSettings();

function saveSettings(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* 隐私模式下忽略 */
  }
}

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
let menuScene: MenuScene | null = null;
let menuRaf = 0;
let music: MusicPlayer | null = null;

let sfx: Sfx | null = null;
let ambient: Ambient | null = null;
/** 局内打开设置时暂停主循环 */
let paused = false;

function showError(stage: string, error: unknown): void {
  showMenuScreen(stage, '重新加载', '画面无法启动。下面这行是具体原因。');
  errorBox.textContent = error instanceof Error ? error.message : String(error);
  errorBox.classList.add('show');
}

function showMenuScreen(heading: string, buttonText: string, tipText: string): void {
  menu.classList.remove('hidden');
  credits.classList.add('hidden');
  hud.classList.add('hidden');
  hud.classList.add('hidden');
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

let bakedLibrary: BakedLibrary | null = null;
let textureMemoryMB = 0;
let lastBakeMs = 0;
let debugMode = false;
let bakeSizeUsed = 0;

function showLoading(stage: string, progress: number): void {
  const panel = document.getElementById('loading');
  const stageLabel = document.getElementById('loadingStage');
  const pct = document.getElementById('loadingPct');
  const bar = document.getElementById('loadingBar');
  if (!panel) return;
  panel.classList.remove('hidden');
  if (stageLabel) stageLabel.textContent = stage;
  if (pct) pct.textContent = `${Math.round(progress * 100)}%`;
  if (bar) bar.style.width = `${Math.round(progress * 100)}%`;
}

function hideLoading(): void {
  document.getElementById('loading')?.classList.add('hidden');
}

async function begin(): Promise<void> {
  if (!grid || running) return;
  running = true;
  const activeGrid = grid;

  stopMenuScene();
  music?.setActive(false);
  music?.halt();
  menu.classList.add('hidden');
  credits.classList.add('hidden');
  errorBox.classList.remove('show');
  errorBox.textContent = '';

  // ---- 关卡：数据驱动的物件与任务 ----
  const level = createLevel0(grid, grid.spawn.x, grid.spawn.y, SEED);
  const validation = validateLevel(grid, grid.spawn.x, grid.spawn.y, level);
  if (!validation.ok) {
    console.warn('[level] 连通性校验未通过：', validation.problems);
  }

  const quests = new QuestLog(level.quests);
  const inventory: InventoryState = createInventory();
  const torch: TorchState = createTorch();
  const registry = new InteractRegistry();

  const propState = new Map<string, 'idle' | 'active' | 'open'>();
  let powered = false;
  let cleared = false;
  let growlTimer = 6;

  const player = createPlayer(grid);
  const entity = createEntity(grid, pickEntitySpawn(grid), SEED);
  let initializedWorld: WorldRender | undefined;

  // ---- 首次（或画质变化）烘焙材质，带进度 ----
  let renderer: WebGLRenderer | undefined;
  let glContext: WebGL2RenderingContext | undefined;

  try {
    glContext = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | undefined;

    if (!glContext) throw new Error('当前设备不支持 WebGL 2');

    renderer = new WebGLRenderer({ canvas, context: glContext });
    const bakeSize = BAKE_SIZE[settings.quality];
    showLoading('准备材质…', 0);

    const started = performance.now();
    bakedLibrary = await bakeLibrary({
      renderer,
      size: bakeSize,
      onProgress: (done, total, label) => {
        const names: Record<string, string> = {
          wall: '墙纸', carpet: '地毯', ceiling: '天花板', lamp: '灯罩',
        };
        showLoading(`正在生成材质：${names[label] ?? label}（${done}/${total}）`, done / total);
      },
    });
    const bakeMs = Math.round(performance.now() - started);
    lastBakeMs = bakeMs;
    bakeSizeUsed = bakeSize;
    textureMemoryMB = estimateTextureMemory(bakedLibrary);
    console.info(`[bake] ${bakeMs}ms, ${bakeSize}px, 贴图约 ${textureMemoryMB.toFixed(1)}MB`);
    showLoading('正在构建场景…', 1);

    initializedWorld = createWorld({
      canvas,
      grid,
      quality: QUALITY_PRESETS[settings.quality],
      renderer,
      context: glContext,
      library: bakedLibrary,
      props: level.props,
    });
    initializedWorld.render(player, 0, 0, entity, 0);
    hideLoading();
  } catch (error) {
    hideLoading();
    initializedWorld?.dispose();
    running = false;
    showError('场景启动失败', error);
    return;
  }

  const world = initializedWorld;
  void renderer;

  // 进入游戏后连续校正几次尺寸，修「要切前后台才恢复比例」
  [0, 60, 200, 600].forEach((delay) => window.setTimeout(() => resize(), delay));

  // ---- 注册关卡交互 ----
  const setProp = (id: string, state: 'idle' | 'active' | 'open'): void => {
    propState.set(id, state);
    world.setPropState(id, state);
  };

  for (const def of level.props) {
    const item: Interactable = {
      id: def.id,
      x: def.x,
      z: def.z,
      radius: def.radius,
      cooldown: 0.5,
      label: () => {
        if (propState.get(def.id) === 'open') return null;

        if (def.kind === 'breaker') {
          return propState.get(def.id) === 'active' ? null : '开启配电箱';
        }
        if (def.kind === 'mains') {
          if (propState.get(def.id) === 'active') return null;
          return quests.isStepDone('level0-main', 'breakers') ? '拉下总闸' : '总闸没有电';
        }
        if (def.kind === 'exit') {
          return powered ? '推开门' : '门锁着';
        }
        if (def.kind === 'locker') return '打开储物柜';
        return def.name;
      },
      onInteract: () => {
        if (propState.get(def.id) === 'open') return false;

        if (def.kind === 'breaker') {
          if (propState.get(def.id) === 'active') return false;
          setProp(def.id, 'active');
          quests.advance('level0-main', 'breakers');
          ensureSfx().play('toggle');
          return true;
        }

        if (def.kind === 'mains') {
          if (!quests.isStepDone('level0-main', 'breakers')) return false;
          if (propState.get(def.id) === 'active') return false;
          setProp(def.id, 'active');
          powered = true;
          world.setPowered(true);
          quests.complete('level0-main', 'mains');
          // 供电恢复会惊动实体
          entity.mode = 'investigate';
          entity.alert = Math.max(entity.alert, 0.6);
          audio.impact();
          return true;
        }

        if (def.kind === 'exit') {
          if (!powered) return false;
          setProp(def.id, 'open');
          amb.door();
          if (!cleared) {
            cleared = true;
            quests.complete('level0-main', 'escape');
            window.setTimeout(() => finishLevel(), 900);
          }
          return true;
        }

        // 储物柜与档案：开箱取物
        setProp(def.id, 'open');
        let got = false;
        for (const loot of def.loot ?? []) {
          const added = addItem(inventory, loot.id, loot.count);
          if (added > 0) got = true;
        }
        if (got) {
          ensureSfx().play('click');
          refreshHotbar();
        }
        return got;
      },
    };
    registry.add(item);
  }

  // ---- HUD 刷新 ----
  const questList = document.getElementById('questList');
  const questCount = document.getElementById('questCount');
  const hotbar = document.querySelector('.hud-hotbar');
  const interactBtn = document.getElementById('btnInteract');
  const torchMeter = document.getElementById('torchMeter');

  function refreshQuestUi(): void {
    const state = quests.get('level0-main');
    if (!state || !questList) return;

    const summary = quests.summary('level0-main');
    if (questCount) questCount.textContent = `${summary.done}/${summary.total}`;

    questList.innerHTML = state.steps
      .map((step) => {
        const need = step.def.need ?? 1;
        const progress = need > 1 ? `（${step.progress}/${need}）` : '';
        const cls = step.done ? 'done' : step.unlocked ? '' : 'locked';
        return `<li class="${cls}"><em></em><span>${step.def.text}${progress}</span></li>`;
      })
      .join('');
  }

  function refreshHotbar(): void {
    if (!hotbar) return;
    const slots = hotbar.querySelectorAll('.slot');
    slots.forEach((slotEl, index) => {
      const stack = inventory.slots[index];
      const el = slotEl as HTMLElement;
      el.classList.toggle('active', index === inventory.selected);
      el.classList.toggle('empty', !stack);
      const label = el.querySelector('i');
      if (label) label.textContent = stack ? ITEMS[stack.id].short : '';
      const count = el.querySelector('b');
      if (count) count.textContent = stack && stack.count > 1 ? String(stack.count) : '';
    });
  }

  function refreshTorch(): void {
    if (!torchMeter) return;
    torchMeter.style.width = `${Math.round(torch.charge * 100)}%`;
    torchMeter.classList.toggle('low', torch.charge < 0.2);
  }

  document.getElementById('btnInteract')?.addEventListener('pointerup', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const label = registry.trigger();
    if (label) {
      ensureSfx().play('click');
      refreshHotbar();
    }
  }, true);

  quests.onChange(() => {
    refreshQuestUi();
    ensureSfx().play('toggle');
  });
  refreshQuestUi();
  refreshHotbar();
  refreshTorch();

  // 物品栏左右切换
  document.querySelectorAll<HTMLButtonElement>('[data-hot]').forEach((button) => {
    button.addEventListener('pointerup', (event) => {
      event.preventDefault();
      event.stopPropagation();
      cycleSlot(inventory, button.dataset.hot === 'next' ? 1 : -1);
      refreshHotbar();
      ensureSfx().play('click');
    }, true);
  });

  // 点头切换槽位
  hotbar?.querySelectorAll<HTMLElement>('.slot').forEach((slotEl, index) => {
    slotEl.addEventListener('pointerup', (event) => {
      event.preventDefault();
      event.stopPropagation();
      inventory.selected = index;
      refreshHotbar();
      ensureSfx().play('click');
    }, true);
  });

  function finishLevel(): void {
    const seconds = Math.floor((performance.now() - startedAt) / 1000);
    stop();
    showMenuScreen('你离开了这一层', '再玩一次', `用时 ${seconds} 秒 · Level 0 已通关`);
    const again = menu.querySelector<HTMLButtonElement>('[data-action="start"]')!;
    again.onclick = () => location.reload();
    startMenuScene();
    ensureMusic().setActive(true);
    ensureMusic().play();
  }
  const input = createInput(canvas, { sensitivity: settings.sensitivity });
  const amb = ensureAmbient();
  amb.startWind();

  const audio = createAudio({ volume: settings.volume });
  void audio.start().catch((error: unknown) => {
    console.warn('音频启动失败，本次静音运行。', error);
  });

  // 进场：先黑屏淡入「LEVEL 0」，2.4 秒后淡出
  const levelCard = document.getElementById('levelCard');
  if (levelCard) {
    levelCard.classList.remove('hidden');
    requestAnimationFrame(() => levelCard.classList.add('show'));
    window.setTimeout(() => {
      levelCard.classList.remove('show');
      window.setTimeout(() => levelCard.classList.add('hidden'), 900);
    }, 1500);
  }

  hud.classList.remove('hidden');
  const perf = document.getElementById('hudPerf');
  applyDebugUi();
  if (perf) {
    perf.textContent = `烘焙 ${lastBakeMs}ms · ${bakeSizeUsed}px · 贴图 ${textureMemoryMB.toFixed(0)}MB`;
  }
  hud.classList.remove('hidden');

  const crouchButton = document.getElementById('btnCrouch');
  const runButton = document.getElementById('btnRun');
  const torchButton = document.getElementById('btnTorch');
  let crouching = false;
  let forceRun = false;

  const toggleCrouch = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    crouching = !crouching;
    crouchButton?.classList.toggle('on', crouching);
  };
  crouchButton?.addEventListener('pointerup', toggleCrouch, true);

  runButton?.addEventListener('pointerup', (event) => {
    event.preventDefault();
    event.stopPropagation();
    forceRun = !forceRun;
    runButton.classList.toggle('on', forceRun);
  }, true);

  torchButton?.addEventListener('pointerup', (event) => {
    event.preventDefault();
    event.stopPropagation();
    torchButton.classList.toggle('on');
    world.toggleTorch?.();
  }, true);


  stopCurrent = () => {
    stop();
    hud.classList.add('hidden');
  };

  const startedAt = performance.now();
  let last = startedAt;
  let raf = 0;
  let yaw = 0;
  let pitch = 0;
  let dying = 0; // 0 = 活着；>0 = 死亡镜头进度（秒）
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

    if (paused) {
      raf = requestAnimationFrame(loop);
      return;
    }

    try {
      if (frameTime > 0) {
        const dt = Math.min(frameTime, 0.1);
        const look = input.takeLook();
        yaw += look.yaw;
        pitch = Math.max(-1.2, Math.min(1.2, pitch + look.pitch));
        const result = stepPlayer(grid!, player, {
          forward: input.state.forward,
          strafe: input.state.strafe,
          yaw,
          sprint: input.state.sprint || forceRun,
          crouch: crouching,
          freeRun: entity.mode === 'chase' || entity.mode === 'grab',
        }, dt);

        // 蹲着几乎没声，跑动最响
        const loudness = player.crouching
          ? (result.speed < 0.2 ? 0 : 0.12)
          : (result.speed < 0.3 ? 0 : Math.min(1, result.speed / 3.2));
        const info = stepEntity(grid!, entity, player, loudness, dt);
        const dist = Math.hypot(entity.x - player.x, entity.z - player.z);
        const stress = Math.max(0, Math.min(1, 1 - dist / 22));

        if (dying > 0) {
          dying += dt;
          world.render(player, yaw, pitch, entity, dt, Math.min(1, dying / 0.9));
          audio.update(dt, { speed: 0, stress: 1, mode: 'grab' });
          if (dying > 1.4) {
            stop();
            document.getElementById('deathFlash')?.classList.remove('on');
            const seconds = Math.floor((now - startedAt) / 1000);
            showMenuScreen('它找到你了', '再来', `你在这一层待了 ${seconds} 秒。`);
            const again = menu.querySelector<HTMLButtonElement>('[data-action="start"]')!;
            again.onclick = () => location.reload();
            startMenuScene();
            ensureMusic().setActive(true);
            ensureMusic().play();
            return;
          }
          raf = requestAnimationFrame(loop);
          return;
        }

        // 交互检测
        // 实体低吼：追逐时频繁，靠近时偶尔
        growlTimer -= dt;
        if (growlTimer <= 0) {
          const chasing = entity.mode === 'chase' || entity.mode === 'grab';
          const near = Math.hypot(entity.x - player.x, entity.z - player.z) < 16;
          if (chasing) {
            amb.growl(1);
            growlTimer = 2.4 + Math.random() * 1.8;
          } else if (near) {
            amb.growl(0.4);
            growlTimer = 7 + Math.random() * 6;
          } else {
            growlTimer = 4;
          }
        }

        const target = registry.update(activeGrid, player.x, player.z, yaw, dt);
        if (interactBtn) {
          const label = target?.label ?? '交互';
          if (interactBtn.textContent !== label) interactBtn.textContent = label;
          interactBtn.classList.toggle('on', target !== null);
        }

        // 手电耗电
        if (torch.on) {
          torch.charge = Math.max(0, torch.charge - dt * 0.006);
          if (torch.charge <= 0) {
            torch.on = false;
            world.toggleTorch?.();
          }
          refreshTorch();
        }

        world.render(player, yaw, pitch, entity, dt);
        audio.update(dt, {
          speed: result.speed,
          stress,
          mode: entity.mode,
          crouching: player.crouching,
          onFootstep: (loudness) => amb.step(loudness),
        });

        // 被抓：先播 1.4 秒死亡镜头，再结算
        if (info.grabbed && dying === 0) {
          dying = 0.0001;
          document.getElementById('deathFlash')?.classList.add('on');
          hud.classList.add('hidden');
          audio.impact();
        }

        hudElapsed += frameTime;
        hudFrames += 1;
        if (hudElapsed >= 0.4) {
          hudFps.textContent = `${(hudFrames / hudElapsed).toFixed(0)} fps`;
          if (debugMode) hudState.textContent = `它 ${Math.round(dist)}m · ${labelOf(entity.mode)}`;
          const bar = document.getElementById('staminaBar');
          if (bar) bar.style.width = `${Math.round(player.stamina * 100)}%`;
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
  canvas.addEventListener('pointerdown', wakeAudio);
  window.addEventListener('pointerdown', wakeAudio);
  resize();
  raf = requestAnimationFrame(loop);
}

// ---- 主菜单背景与音乐 ----
function startMenuScene(): void {
  if (menuScene) return;
  const canvas = document.getElementById('menuCanvas') as HTMLCanvasElement | null;
  if (!canvas) return;

  try {
    menuScene = createMenuScene(canvas);
  } catch (error) {
    console.warn('主菜单背景启动失败', error);
    return;
  }

  menuScene.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
  let last = performance.now();

  const loop = (now: number): void => {
    menuRaf = requestAnimationFrame(loop);
    if (!menuScene) return;
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (dt > 0) menuScene.render(dt);
  };
  menuRaf = requestAnimationFrame(loop);
}

function stopMenuScene(): void {
  if (menuRaf) cancelAnimationFrame(menuRaf);
  menuRaf = 0;
  menuScene?.dispose();
  menuScene = null;
}

function ensureMusic(): MusicPlayer {
  if (!music) {
    music = createMusic('music/menu.ogg', 1);
  }
  return music;
}

function ensureSfx(): Sfx {
  if (!sfx) sfx = createSfx(Math.max(0.6, settings.volume));
  return sfx;
}

function ensureAmbient(): Ambient {
  if (!ambient) ambient = createAmbient(Math.max(0.7, settings.volume));
  return ambient;
}

/** 给菜单和设置里的可点元素挂上点击/悬停音效 */
function bindUiSounds(): void {
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('button, [data-action], [data-quality]')) ensureSfx().play('click');
  }, true);
  document.addEventListener('pointerenter', (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('#menuItems button')) ensureSfx().play('hover');
  }, true);
}

// ---- 左侧功能栏 ----
function bindSidebar(): void {
  const sidebar = document.getElementById('sideBar');
  if (!sidebar) return;

  sidebar.addEventListener('pointerup', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-panel]');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();

    const panel = button.dataset.panel;
    sidebar.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
    button.classList.add('active');

    const hint = document.getElementById('hudState');
    if (panel === 'archive') {
      openArchive();
      return;
    }
    if (panel === 'quest') {
      document.getElementById('questPanel')?.classList.toggle('hidden');
      return;
    }
    if (hint) {
      hint.textContent = panel === 'bag' ? '背包是空的' : '这一层的平面图还没画出来';
    }
  }, true);
}

function openArchive(): void {
  const panel = document.getElementById('archive');
  if (!panel) return;
  paused = true;
  hud.classList.add('hidden');
  panel.classList.remove('hidden');
}

function closeArchive(): void {
  document.getElementById('archive')?.classList.add('hidden');
  hud.classList.remove('hidden');
  paused = false;
}

// ---- 设置页 ----
function applyDebugUi(): void {
  const perf = document.getElementById('hudPerf');
  perf?.classList.toggle('hidden', !debugMode);
  const state = document.getElementById('hudState');
  if (state) state.classList.toggle('hidden', !debugMode);
  // FPS 也只在调试模式显示
  const fps = document.getElementById('hudFps');
  if (fps) fps.classList.toggle('hidden', !debugMode);
}

function bindSettings(): void {
  const panel = document.getElementById('settings');
  const qualityGroup = document.getElementById('qualityGroup');
  const sensitivity = document.getElementById('sensitivity') as HTMLInputElement | null;
  const volumeInput = document.getElementById('volume') as HTMLInputElement | null;
  const sensitivityValue = document.getElementById('sensitivityValue');
  const volumeValue = document.getElementById('volumeValue');
  const hint = document.getElementById('qualityHint');
  if (!panel || !qualityGroup || !sensitivity || !volumeInput) return;

  const paintQuality = (): void => {
    qualityGroup.querySelectorAll<HTMLButtonElement>('button[data-quality]').forEach((button) => {
      button.classList.toggle('active', button.dataset.quality === settings.quality);
    });
  };

  sensitivity.value = String(Math.round(settings.sensitivity * 100));
  volumeInput.value = String(Math.round(settings.volume * 100));
  if (sensitivityValue) sensitivityValue.textContent = `${sensitivity.value}%`;
  if (volumeValue) volumeValue.textContent = `${volumeInput.value}%`;
  paintQuality();

  qualityGroup.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-quality]');
    if (!button || !button.dataset.quality) return;
    settings.quality = button.dataset.quality as QualityLevel;
    paintQuality();
    saveSettings();
    if (hint) hint.textContent = '画质已保存，下次进入时生效。';
  });

  sensitivity.addEventListener('input', () => {
    settings.sensitivity = Number(sensitivity.value) / 100;
    if (sensitivityValue) sensitivityValue.textContent = `${sensitivity.value}%`;
    saveSettings();
  });

  volumeInput.addEventListener('input', () => {
    settings.volume = Number(volumeInput.value) / 100;
    if (volumeValue) volumeValue.textContent = `${volumeInput.value}%`;
    saveSettings();
  });
}

// ---- 局内设置 ----
let inGameSettings = false;

function openSettingsInGame(): void {
  inGameSettings = true;
  paused = true;
  // 摇杆和蹲键必须让开，否则会盖住设置页的按钮
  hud.classList.add('hidden');
  document.getElementById('settings')?.classList.remove('hidden');
}

function closeSettingsInGame(): void {
  if (!inGameSettings) return;
  inGameSettings = false;
  paused = false;
  document.getElementById('settings')?.classList.add('hidden');
  hud.classList.remove('hidden');
}

document.addEventListener('pointerup', (event) => {
  const target = event.target as HTMLElement | null;
  if (!target) return;

  if (target.closest('#btnSettings') && running) {
    event.preventDefault();
    event.stopPropagation();
    openSettingsInGame();
    return;
  }
  if (target.closest('#btnCloseSettings')) {
    event.preventDefault();
    event.stopPropagation();
    closeSettingsInGame();
    return;
  }
  if (target.closest('#btnToMenu') && running) {
    event.preventDefault();
    event.stopPropagation();
    inGameSettings = false;
    quitToMenu();
  }
}, true);

// ---- 退出到主菜单 ----
function quitToMenu(): void {
  // 回主菜单时务必关掉设置面板，避免残留遮罩
  inGameSettings = false;
  paused = false;
  document.getElementById('settings')?.classList.add('hidden');
  document.getElementById('archive')?.classList.add('hidden');
  document.getElementById('levelCard')?.classList.add('hidden');
  document.getElementById('deathFlash')?.classList.remove('on');
  const stop = stopCurrent;
  stopCurrent = null;
  if (stop) stop();
  hud.classList.add('hidden');
  hud.classList.add('hidden');
  showMenuScreen('THE BACKROOMS', '继续游戏', '刚才那一层还在。');
  startMenuScene();
  ensureMusic().setActive(true);
  ensureMusic().play();
}

// 用捕获阶段绑，避免被 canvas 的指针捕获吃掉
document.addEventListener('pointerup', (event) => {
  const target = event.target as HTMLElement | null;
  if (!target || !target.closest('#btnQuit')) return;
  event.preventDefault();
  event.stopPropagation();
  quitToMenu();
}, true);

document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement | null;
  if (!target || !target.closest('#btnQuit')) return;
  event.preventDefault();
  quitToMenu();
}, true);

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
    } else if (action === 'settings') {
      menu.classList.add('hidden');
      document.getElementById('settings')?.classList.remove('hidden');
    } else if (action === 'back') {
      if (inGameSettings) {
        closeSettingsInGame();
        return;
      }
      credits.classList.add('hidden');
      document.getElementById('settings')?.classList.add('hidden');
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
  bindSettings();
  startMenuScene();
  bindUiSounds();

  // 冷启动首帧尺寸可能不准：校正菜单画布
  [0, 80, 300, 800].forEach((delay) => {
    window.setTimeout(() => {
      const c = document.getElementById('menuCanvas') as HTMLCanvasElement | null;
      if (c) menuScene?.resize(c.clientWidth || window.innerWidth, c.clientHeight || window.innerHeight);
    }, delay);
  });
  window.visualViewport?.addEventListener('resize', () => {
    const c = document.getElementById('menuCanvas') as HTMLCanvasElement | null;
    if (c) menuScene?.resize(c.clientWidth || window.innerWidth, c.clientHeight || window.innerHeight);
  });
  bindSidebar();
  document.getElementById('btnCloseArchive')?.addEventListener('pointerup', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeArchive();
  }, true);
  // 主菜单一出现就尝试播放；被浏览器拦会在第一次点击时自动补上
  ensureMusic().play();
} catch (error) {
  showError('地图生成失败', error);
}
