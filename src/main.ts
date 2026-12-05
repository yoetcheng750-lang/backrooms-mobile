import { createAudio } from './audio/rig';
import { createInput } from './input/touch';
import { createEntity, stepEntity } from './logic/entity';
import { CELL_SIZE_METERS, generate, isWalkable, type GridPoint, type MazeGrid } from './logic/maze';
import { createPlayer, stepPlayer } from './logic/player';
import { createMusic, type MusicPlayer } from './audio/music';
import { createAmbient, type Ambient } from './audio/samples';
import { createSfx, type Sfx } from './audio/sfx';
import { createMenuScene, type MenuScene } from './render/menuScene';
import { WebGLRenderer } from 'three';
import { bakeLibrary, estimateTextureMemory, type BakedLibrary } from './render/bakeTextures';
import {
  DRAGGABLE, applyLayout, inspectLayout, loadLayout, resetLayout,
  saveLayout, type LayoutMap,
} from './input/layout';
import { InteractRegistry, type Interactable } from './logic/interact';
import {
  addItem, createInventory, createTorch, cycleSlot,
  ITEMS, type InventoryState, type TorchState,
} from './logic/inventory';
import { createLevel0, validateLevel, type LevelDef } from './logic/level';
import { clearErrors, formatErrors, installGlobalErrorHook, logError } from './logic/log';
import { QuestLog } from './logic/quest';
import { LEVELS, getLevel } from './logic/levels';
import {
  checkSaveHealth, createSave, deleteSave, formatDate, formatPlayTime,
  getSave, listSaves, setActiveSave, updateSave, type SaveSlot,
} from './logic/save';
import { createWorld, QUALITY_PRESETS, type QualityLevel, type WorldRender } from './render/world';

const params = new URLSearchParams(location.search);

interface Settings {
  quality: QualityLevel;
  sensitivity: number; // 0.3 ~ 2.0
  volume: number; // 0 ~ 1
  musicVolume: number; // 0 ~ 1
  /** 帧率上限，30 / 60 / 90 / 120 */
  fpsCap: number;
}

const SETTINGS_KEY = 'backrooms.settings.v1';

/** 烘焙分辨率：低档 512，中 1024，高 2048 */
const BAKE_SIZE: Record<QualityLevel, number> = { low: 512, medium: 1024, high: 2048 };

function loadSettings(): Settings {
  const fallback: Settings = {
    quality: 'high', sensitivity: 100, volume: 0.85, musicVolume: 1, fpsCap: 120,
  };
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
      musicVolume: typeof parsed.musicVolume === 'number' ? parsed.musicVolume : fallback.musicVolume,
      fpsCap: typeof parsed.fpsCap === 'number' ? parsed.fpsCap : fallback.fpsCap,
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
let level: LevelDef | null = null;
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

/** 侧栏按钮要用的当前会话数据，begin() 里赋值 */
const hudSession: {
  inventory: InventoryState;
  player: { x: number; z: number };
  props: ReadonlyArray<{ kind: string; x: number; z: number }>;
  grid: MazeGrid | null;
} = {
  inventory: { slots: [null, null, null, null, null], selected: 0 },
  player: { x: 0, z: 0 },
  props: [],
  grid: null,
};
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

let currentSaveId: string | null = null;
let sessionStartedAt = 0;

async function begin(slot: SaveSlot | null = null): Promise<void> {
  if (running) return;

  // 用存档里的种子重建地图，保证读档后是同一张图
  const seed = slot?.snapshot.seed ?? SEED;
  grid = generate(seed, { w: MAP_W, h: MAP_H });
  level = createLevel0(grid, grid.spawn.x, grid.spawn.y, seed);

  running = true;
  currentSaveId = slot?.id ?? null;
  setActiveSave(currentSaveId);
  sessionStartedAt = Date.now();
  const activeGrid = grid;

  stopMenuScene();
  music?.setActive(false);
  music?.halt();
  menu.classList.add('hidden');
  credits.classList.add('hidden');
  errorBox.classList.remove('show');
  errorBox.textContent = '';

  // ---- 关卡：数据驱动的物件与任务 ----
  const validation = validateLevel(grid, grid.spawn.x, grid.spawn.y, level);
  if (!validation.ok) {
    console.warn('[level] 连通性校验未通过：', validation.problems);
  }

  const quests = new QuestLog(level.quests);
  const inventory: InventoryState = createInventory();
  const torch: TorchState = createTorch();
  const registry = new InteractRegistry();

  hudSession.inventory = inventory;
  hudSession.props = level.props;
  hudSession.grid = activeGrid;

  const propState = new Map<string, 'idle' | 'active' | 'open'>();
  let powered = false;
  let cleared = false;
  let growlTimer = 6;
  let interactTick = 0;
  let currentTarget: ReturnType<InteractRegistry['update']> = null;
  // 这次游戏会话的所有监听器都挂在它上面，退出时一次性清干净
  const session = new AbortController();
  const sig = session.signal;

  const player = createPlayer(grid);
  hudSession.player = player;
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

        const loot = def.loot ?? [];
        if (loot.length === 0) {
          notify('柜子是空的', 'warn');
          return true;
        }

        const gained: string[] = [];
        const full: string[] = [];
        for (const entry of loot) {
          const added = addItem(inventory, entry.id, entry.count);
          if (added > 0) gained.push(`${ITEMS[entry.id].name}${added > 1 ? ` ×${added}` : ''}`);
          if (added < entry.count) full.push(ITEMS[entry.id].name);
        }

        ensureSfx().play('click');
        refreshHotbar();

        if (gained.length > 0) notify(`获得 ${gained.join('、')}`, 'good');
        if (full.length > 0) notify(`背包已满，${full.join('、')} 没能装下`, 'warn');

        // 进入存档快照，读档后还有
        return true;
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
    if (questCount) questCount.textContent = `(${summary.done}/${summary.total})`;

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
    document.querySelectorAll<HTMLElement>('#hud .hud-slot').forEach((el) => {
      const index = Number(el.dataset.slot ?? '-1');
      if (index < 0) return;
      const stack = inventory.slots[index];
      el.classList.toggle('active', index === inventory.selected);
      el.classList.toggle('empty', !stack);
      const label = el.querySelector('i');
      if (label) label.textContent = stack ? ITEMS[stack.id].short : '空';
      const count = el.querySelector('b');
      if (count) count.textContent = stack && stack.count > 1 ? `${index + 1} ×${stack.count}` : String(index + 1);
    });
  }

  let lastTorchStep = -1;
  let lastInteractLabel = '';

  function refreshStamina(): void {
    const bar = document.getElementById('staminaBar');
    if (bar) bar.style.width = `${Math.round(player.stamina * 100)}%`;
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
  }, { capture: true, signal: sig });

  function refreshQuestMini(): void {
    const box = document.getElementById('questMini');
    if (!box) return;
    const current = quests.currentStep('level0-main');
    if (!current) {
      box.textContent = '本层任务已完成';
      return;
    }
    const need = current.def.need ?? 1;
    const progress = need > 1 ? `（${current.progress}/${need}）` : '';
    box.textContent = `${current.def.text}${progress}`;
  }

  quests.onChange((event) => {
    refreshQuestUi();
    refreshQuestMini();
    ensureSfx().play('toggle');
    if (event.type === 'step-done') {
      const step = quests.get(event.quest)?.steps.find((st) => st.def.id === event.step);
      if (step) notify(`任务完成：${step.def.text}`, 'good');
    }
    if (event.type === 'quest-done') notify('本层任务全部完成', 'good');
  });
  refreshQuestUi();
  refreshQuestMini();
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
    }, { capture: true, signal: sig });
  });

  // 点头切换槽位
  hotbar?.querySelectorAll<HTMLElement>('.slot').forEach((slotEl, index) => {
    slotEl.addEventListener('pointerup', (event) => {
      event.preventDefault();
      event.stopPropagation();
      inventory.selected = index;
      refreshHotbar();
      ensureSfx().play('click');
    }, { capture: true, signal: sig });
  });

  // ---- 存档：读档恢复 + 定时自动保存 ----
  if (slot) {
    const snap = slot.snapshot;
    // 恢复玩家位置（只在可达格上才用）
    const gx = Math.floor(snap.player.x / 3);
    const gy = Math.floor(snap.player.z / 3);
    if (isWalkable(activeGrid, gx, gy) && (snap.player.x !== 0 || snap.player.z !== 0)) {
      player.x = snap.player.x;
      player.z = snap.player.z;
    }
    // 恢复背包与手电
    for (let i = 0; i < inventory.slots.length; i += 1) {
      const slotData = snap.inventory?.slots?.[i] ?? null;
      inventory.slots[i] = slotData ? { ...slotData } : null;
    }
    inventory.selected = snap.inventory?.selected ?? 0;
    if (snap.torch) {
      torch.charge = Math.max(0, Math.min(1, snap.torch.charge));
      torch.on = snap.torch.on && torch.charge > 0;
    }
    // 恢复任务进度
    for (const step of snap.quest?.steps ?? []) {
      if (step.done) quests.complete(snap.quest.id, step.id);
      else if (step.progress > 0) quests.advance(snap.quest.id, step.id, step.progress);
    }
    refreshQuestUi();
    refreshHotbar();
    refreshTorch();
  }

  /** 把当前状态写回存档 */
  function writeCurrentSave(extraPlayTime: number): void {
    if (!currentSaveId) return;
    const prev = getSave(currentSaveId);
    updateSave(currentSaveId, {
      playTime: (prev?.playTime ?? 0) + extraPlayTime,
      snapshot: {
        seed,
        levelId: 'level-0',
        player: { x: player.x, z: player.z, yaw, pitch },
        inventory: { slots: inventory.slots.map((s) => (s ? { ...s } : null)), selected: inventory.selected },
        torch: { ...torch },
        quest: {
          id: 'level0-main',
          steps: (quests.get('level0-main')?.steps ?? []).map((st) => ({
            id: st.def.id, progress: st.progress, done: st.done,
          })),
        },
        archives: [],
      },
    });
  }

  // 每 25 秒自动存一次；退出时再存一次
  const autoSaveTimer = window.setInterval(() => {
    if (!running) return;
    writeCurrentSave(25);
    // 右上角短暂提示保存成功
    const tip = document.getElementById('saveTip');
    if (tip) {
      tip.classList.add('show');
      window.setTimeout(() => tip.classList.remove('show'), 1200);
    }
  }, 25000);
  sig.addEventListener('abort', () => {
    window.clearInterval(autoSaveTimer);
    if (running) writeCurrentSave(Math.round((Date.now() - sessionStartedAt) / 1000) % 100000);
  });

  function finishLevel(): void {
    const seconds = Math.floor((performance.now() - startedAt) / 1000);
    writeCurrentSave(seconds);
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
  crouchButton?.addEventListener('pointerup', toggleCrouch, { capture: true, signal: sig });

  runButton?.addEventListener('pointerup', (event) => {
    event.preventDefault();
    event.stopPropagation();
    forceRun = !forceRun;
    runButton.classList.toggle('on', forceRun);
  }, { capture: true, signal: sig });

  torchButton?.addEventListener('pointerup', (event) => {
    event.preventDefault();
    event.stopPropagation();
    torchButton.classList.toggle('on');
    world.toggleTorch?.();
  }, { capture: true, signal: sig });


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
    // 1) 先断开这一局的所有 DOM 监听，避免下次进入时重复注册
    session.abort();
    // 2) 停掉动画帧与输入
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    input.dispose();
    // 3) 停掉 AudioContext 与采样（风声、脚步、低吼）
    audio.dispose();
    ambient?.stopWind();
    // 4) 释放渲染资源，画布交回菜单场景
    world.dispose();
    // 5) 清空交互与任务状态，下次进入重新建
    registry.clear();
    dying = 0;
    paused = false;
    running = false;
  }

  function contextLost(): void {
    stop();
    showError('图形连接中断', new Error('WebGL 2 已断开，请重新加载以恢复画面。'));
  }

  let lastRender = 0;

  function loop(now: number): void {
    raf = 0;

    // 帧率上限：不到间隔就跳过这一帧（仍保留 RAF 回调节奏）
    const minInterval = 1000 / Math.max(30, settings.fpsCap || 120);
    if (now - lastRender < minInterval - 1) {
      raf = requestAnimationFrame(loop);
      return;
    }
    lastRender = now;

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

        interactTick += 1;
        if (interactTick % 2 === 0) {
          const target = registry.update(activeGrid, player.x, player.z, yaw, dt * 2);
          currentTarget = target;
        }
        if (interactBtn) {
          const label = currentTarget?.label ?? '交互';
          if (label !== lastInteractLabel) {
            lastInteractLabel = label;
            interactBtn.textContent = label;
            interactBtn.classList.toggle('on', currentTarget !== null);
          }
        }

        // 手电耗电（每帧只改数值，UI 按 4% 步进刷新，避免每帧重排）
        if (torch.on) {
          torch.charge = Math.max(0, torch.charge - dt * 0.006);
          if (torch.charge <= 0) {
            torch.on = false;
            world.toggleTorch?.();
            refreshTorch();
          } else {
            const percent = Math.round(torch.charge * 25);
            if (percent !== lastTorchStep) {
              lastTorchStep = percent;
              refreshTorch();
            }
          }
        }

        refreshStamina();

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
          fpsSample = hudFrames / hudElapsed;
          frameTimeMs = 1000 / Math.max(1, fpsSample);
          hudFps.textContent = `${fpsSample.toFixed(0)} fps`;
          if (debugMode) refreshDebugReadout();
          entityDebugText = `mode=${entity.mode} dist=${dist.toFixed(1)}m alert=${entity.alert.toFixed(2)}`;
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

  window.addEventListener('resize', resize, { signal: sig });
  document.addEventListener('visibilitychange', visibilityChanged, { signal: sig });
  canvas.addEventListener('webglcontextlost', contextLost, { signal: sig });
  const wakeAudio = (): void => {
    void audio.start().catch(() => {});
  };
  canvas.addEventListener('pointerdown', wakeAudio, { signal: sig });
  window.addEventListener('pointerdown', wakeAudio, { signal: sig });
  resize();
  raf = requestAnimationFrame(loop);
}

// ---- 布局预设 ----
const PRESET_KEY = 'backrooms.layout.presets.v1';

interface Preset { name: string; layout: LayoutMap }

function loadPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(PRESET_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is Preset =>
      !!p && typeof p === 'object' &&
      typeof (p as Preset).name === 'string' &&
      !!(p as Preset).layout);
  } catch {
    return [];
  }
}

function savePresets(list: Preset[]): void {
  try {
    localStorage.setItem(PRESET_KEY, JSON.stringify(list));
  } catch {
    /* 忽略 */
  }
}

let presets = loadPresets();
let activePresetName = '默认';

// ---- 自定义按键布局 ----
let layout: LayoutMap = loadLayout();
applyLayout(layout);

let layoutEditing = false;

let layoutEditorTarget: string | null = null;

/** 打开独立的布局编辑界面：暂停游戏，只显示可拖动的 HUD */
function openLayoutEditor(): void {
  if (!running) {
    // 主菜单里没进游戏，HUD 不存在，先提示
    const state = document.getElementById('settingsSaveState');
    if (state) {
      state.textContent = '请先进入游戏，再编辑按键布局';
      state.style.color = '#ad4842';
      window.setTimeout(() => {
        state.textContent = '';
        state.style.color = '';
      }, 2200);
    }
    return;
  }

  const editor = document.getElementById('layoutEditor');
  const stage = document.getElementById('layoutStage');
  if (!editor || !stage) return;

  // 把真实的 HUD 元素搬进编辑舞台，保存时再搬回
  stage.innerHTML = '';
  const hudEl = document.getElementById('hud');
  if (hudEl) hudEl.style.visibility = 'hidden';

  for (const key of DRAGGABLE) {
    const source = document.querySelector<HTMLElement>(`#hud [data-drag="${key}"]`);
    if (!source) continue;
    const clone = source.cloneNode(true) as HTMLElement;
    clone.dataset.drag = key;
    clone.style.left = `${(layout[key]?.x ?? 0.5) * 100}%`;
    clone.style.top = `${(layout[key]?.y ?? 0.5) * 100}%`;
    clone.style.transform = `translate(-50%, -50%) scale(${layout[key]?.scale ?? 1})`;
    stage.appendChild(clone);
  }

  paused = true;
  editor.classList.remove('hidden');
  document.getElementById('settings')?.classList.add('hidden');
  renderPresets();

  // 选中态
  stage.querySelectorAll<HTMLElement>('[data-drag]').forEach((el) => {
    el.addEventListener('pointerdown', () => {
      layoutEditorTarget = el.dataset.drag ?? null;
      stage.querySelectorAll('[data-drag]').forEach((x) => x.classList.remove('dragging'));
      el.classList.add('dragging');
      const scale = layout[layoutEditorTarget ?? '']?.scale ?? 1;
      const slider = document.getElementById('layoutScale') as HTMLInputElement | null;
      if (slider) slider.value = String(Math.round(scale * 100));
      const label = document.getElementById('layoutScaleValue');
      if (label) label.textContent = `${Math.round(scale * 100)}%`;
    });
  });
}

function closeLayoutEditor(save: boolean): void {
  document.getElementById('layoutEditor')?.classList.add('hidden');
  const hudEl = document.getElementById('hud');
  if (hudEl) hudEl.style.visibility = '';
  if (save) saveLayout(layout);
  applyLayout(layout);
  paused = false;
  showScreen(running ? 'none' : 'menu');
}

function renderPresets(): void {
  const box = document.getElementById('layoutPresets');
  if (!box) return;
  box.innerHTML = ['默认', ...presets.map((p) => p.name)]
    .map((name) => `<button type="button" data-preset="${escapeHtml(name)}" class="${name === activePresetName ? 'active' : ''}">${escapeHtml(name)}</button>`)
    .join('');

  box.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((button) => {
    button.addEventListener('click', () => {
      const name = button.dataset.preset ?? '默认';
      const preset = presets.find((p) => p.name === name);
      layout = preset ? { ...preset.layout } : { ...loadLayout() };
      activePresetName = name;
      applyLayout(layout);
      renderPresets();
      // 同步到编辑舞台
      document.querySelectorAll<HTMLElement>('#layoutStage [data-drag]').forEach((el) => {
        const key = el.dataset.drag;
        if (!key || !layout[key]) return;
        el.style.left = `${layout[key]!.x * 100}%`;
        el.style.top = `${layout[key]!.y * 100}%`;
        el.style.transform = `translate(-50%, -50%) scale(${layout[key]!.scale})`;
      });
    });
  });
}

function setLayoutEditing(editing: boolean): void {
  layoutEditing = editing;
  const hudEl = document.getElementById('hud');
  hudEl?.classList.toggle('editing', editing);
  document.getElementById('layoutTools')?.classList.toggle('hidden', !editing);

  if (!editing) {
    saveLayout(layout);
    const issues = inspectLayout(layout);
    if (issues.length > 0) {
      console.warn('[layout] 检测到问题：', issues);
      notify(`布局有 ${issues.length} 处问题，已自动修正`, 'warn');
      layout = loadLayout();
      applyLayout(layout);
    }
  }
}

function bindLayoutEditorControls(): void {
  const stage = document.getElementById('layoutStage');
  if (!stage) return;

  let drag: { key: string; id: number; sx: number; sy: number; bx: number; by: number } | null = null;

  stage.addEventListener('pointerdown', (event) => {
    const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-drag]');
    if (!el) return;
    const key = el.dataset.drag;
    if (!key || !layout[key]) return;

    event.preventDefault();
    event.stopPropagation();
    layoutEditorTarget = key;
    el.classList.add('dragging');
    drag = { key, id: event.pointerId, sx: event.clientX, sy: event.clientY, bx: layout[key]!.x, by: layout[key]!.y };
    el.setPointerCapture?.(event.pointerId);

    const slider = document.getElementById('layoutScale') as HTMLInputElement | null;
    if (slider) slider.value = String(Math.round(layout[key]!.scale * 100));
    const label = document.getElementById('layoutScaleValue');
    if (label) label.textContent = `${Math.round(layout[key]!.scale * 100)}%`;
  }, true);

  stage.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const rect = stage.getBoundingClientRect();
    const nx = drag.bx + (event.clientX - drag.sx) / Math.max(1, rect.width);
    const ny = drag.by + (event.clientY - drag.sy) / Math.max(1, rect.height);
    const item = layout[drag.key];
    if (!item) return;
    item.x = Math.max(0.04, Math.min(0.96, nx));
    item.y = Math.max(0.06, Math.min(0.94, ny));

    const el = stage.querySelector<HTMLElement>(`[data-drag="${drag.key}"]`);
    if (el) {
      el.style.left = `${item.x * 100}%`;
      el.style.top = `${item.y * 100}%`;
      el.style.transform = `translate(-50%, -50%) scale(${item.scale})`;
    }
  }, true);

  const end = (): void => { drag = null; };
  stage.addEventListener('pointerup', end, true);
  stage.addEventListener('pointercancel', end, true);

  // 大小滑块
  document.getElementById('layoutScale')?.addEventListener('input', (event) => {
    const value = Number((event.target as HTMLInputElement).value) || 100;
    const label = document.getElementById('layoutScaleValue');
    if (label) label.textContent = `${value}%`;
    const key = layoutEditorTarget;
    if (!key || !layout[key]) return;
    layout[key]!.scale = value / 100;
    const el = stage.querySelector<HTMLElement>(`[data-drag="${key}"]`);
    if (el) el.style.transform = `translate(-50%, -50%) scale(${layout[key]!.scale})`;
  });

  document.getElementById('btnLayoutClose')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeLayoutEditor(false);
  });
  document.getElementById('btnLayoutSave')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeLayoutEditor(true);
    notify('按键布局已保存', 'good');
  });
  document.getElementById('btnLayoutReset')?.addEventListener('click', () => {
    layout = resetLayout();
    activePresetName = '默认';
    closeLayoutEditor(true);
    openLayoutEditor();
  });

  document.getElementById('btnPresetNew')?.addEventListener('click', () => {
    const name = `预设 ${presets.length + 1}`;
    presets = [...presets, { name, layout: JSON.parse(JSON.stringify(layout)) as LayoutMap }];
    savePresets(presets);
    activePresetName = name;
    renderPresets();
  });

  document.getElementById('btnPresetDelete')?.addEventListener('click', () => {
    if (activePresetName === '默认') return;
    presets = presets.filter((p) => p.name !== activePresetName);
    savePresets(presets);
    activePresetName = '默认';
    renderPresets();
  });
}

function bindLayoutDrag(): void {
  const hudEl = document.getElementById('hud');
  if (!hudEl) return;

  let dragging: { key: string; pointerId: number; startX: number; startY: number; baseX: number; baseY: number } | null = null;
  let pinch: { key: string; startScale: number; startDist: number } | null = null;
  const pointers = new Map<number, { x: number; y: number }>();

  hudEl.addEventListener('pointerdown', (event) => {
    if (!layoutEditing) return;
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-drag]');
    if (!target) return;

    const key = target.dataset.drag;
    if (!key) return;

    event.preventDefault();
    event.stopPropagation();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      pinch = {
        key,
        startScale: layout[key]?.scale ?? 1,
        startDist: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)),
      };
      return;
    }

    dragging = {
      key,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseX: layout[key]?.x ?? 0.5,
      baseY: layout[key]?.y ?? 0.5,
    };
    target.setPointerCapture?.(event.pointerId);
  }, true);

  hudEl.addEventListener('pointermove', (event) => {
    if (!layoutEditing) return;
    if (pointers.has(event.pointerId)) {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }

    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.max(20, Math.hypot(a.x - b.x, a.y - b.y));
      const next = Math.max(0.7, Math.min(1.6, pinch.startScale * (dist / pinch.startDist)));
      if (layout[pinch.key]) {
        layout[pinch.key]!.scale = next;
        applyLayout(layout);
      }
      return;
    }

    if (!dragging || event.pointerId !== dragging.pointerId) return;
    const width = window.innerWidth || 1;
    const height = window.innerHeight || 1;
    const nextX = dragging.baseX + (event.clientX - dragging.startX) / width;
    const nextY = dragging.baseY + (event.clientY - dragging.startY) / height;

    const item = layout[dragging.key];
    if (!item) return;
    item.x = Math.max(0.04, Math.min(0.96, nextX));
    item.y = Math.max(0.06, Math.min(0.94, nextY));
    applyLayout(layout);
  }, true);

  const endDrag = (event: PointerEvent): void => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (dragging && event.pointerId === dragging.pointerId) dragging = null;
  };
  hudEl.addEventListener('pointerup', endDrag, true);
  hudEl.addEventListener('pointercancel', endDrag, true);
}

// ---- HUD 三模式 ----
type HudMode = 'full' | 'compact' | 'immersive';
const HUD_MODE_KEY = 'backrooms.hudMode.v1';

let hudMode: HudMode = ((): HudMode => {
  try {
    const raw = localStorage.getItem(HUD_MODE_KEY);
    if (raw === 'compact' || raw === 'immersive' || raw === 'full') return raw;
  } catch {
    /* 忽略 */
  }
  return 'full';
})();

function applyHudMode(mode: HudMode): void {
  hudMode = mode;
  const hudEl = document.getElementById('hud');
  if (hudEl) {
    hudEl.classList.remove('mode-full', 'mode-compact', 'mode-immersive');
    hudEl.classList.add(`mode-${mode}`);
  }

  // 直接控制 display：不依赖 CSS 优先级，点了就一定有变化
  const show = (selector: string, visible: boolean): void => {
    document.querySelectorAll<HTMLElement>(`#hud ${selector}`).forEach((el) => {
      el.style.display = visible ? '' : 'none';
    });
  };

  // 基础操作：任何模式都必须保留（沉浸模式不是无 UI）
  show('#stick', true);
  show('#btnRun', true);
  show('#btnCrouch', true);
  show('#btnTorch', true);
  show('#btnInteract', true);
  show('#btnHudMode', true);

  // 状态与任务
  show('.hud-status', mode !== 'immersive');
  show('.hud-quest', mode === 'full');
  show('.hud-quest--mini', mode === 'compact');

  // 物品栏与功能导航
  show('.hud-hotbar', mode === 'full');
  show('.hud-icons', mode === 'full');
  show('#hudMore', mode !== 'full');

  // 同步模式面板的选中态
  document.querySelectorAll('#hudModePanel [data-mode]').forEach((el) => {
    el.classList.toggle('active', (el as HTMLElement).dataset.mode === mode);
  });

  try {
    localStorage.setItem(HUD_MODE_KEY, mode);
  } catch {
    /* 忽略 */
  }
}

function toggleHudModePanel(): void {
  document.getElementById('hudModePanel')?.classList.toggle('hidden');
}


// ---- 背包与地图浮层 ----
function openHudPanel(kind: 'bag' | 'map', deps: {
  inventory: InventoryState;
  grid: MazeGrid;
  player: { x: number; z: number };
  props: ReadonlyArray<{ kind: string; x: number; z: number }>;
}): void {
  const panel = document.getElementById('hudPanel');
  const title = document.getElementById('hudPanelTitle');
  const body = document.getElementById('hudPanelBody');
  if (!panel || !title || !body) return;

  title.textContent = kind === 'bag' ? '背包' : '地图';
  body.innerHTML = '';

  if (kind === 'bag') {
    const rows = deps.inventory.slots.map((stack, index) => {
      const active = index === deps.inventory.selected ? ' active' : '';
      if (!stack) {
        return `<div class="bag-row${active}"><b>${index + 1}</b><span class="grow">空</span></div>`;
      }
      const def = ITEMS[stack.id];
      return `<div class="bag-row${active}"><b>${index + 1}</b><span class="grow">${def.name}</span><span class="cnt">×${stack.count}</span></div>`;
    });
    body.innerHTML = rows.join('') || '<p class="ui-row__note">背包是空的，去储物柜找点东西</p>';
  } else {
    // 只画出已探索区域：以玩家为中心 21×21 格
    const radius = 10;
    const cellX = Math.floor(deps.player.x / CELL_SIZE_METERS);
    const cellY = Math.floor(deps.player.z / CELL_SIZE_METERS);
    const propCells = new Set(
      deps.props.map((p) => `${Math.floor(p.x / CELL_SIZE_METERS)},${Math.floor(p.z / CELL_SIZE_METERS)}`),
    );

    const cells: string[] = [];
    for (let y = cellY - radius; y <= cellY + radius; y += 1) {
      for (let x = cellX - radius; x <= cellX + radius; x += 1) {
        const walkable = isWalkable(deps.grid, x, y);
        const cls: string[] = [walkable ? 'seen' : 'wall'];
        if (propCells.has(`${x},${y}`)) cls.push('prop');
        if (x === cellX && y === cellY) cls.push('player');
        cells.push(`<i class="${cls.join(' ')}"></i>`);
      }
    }
    body.innerHTML = `<div class="map-grid" style="grid-template-columns:repeat(${radius * 2 + 1},1fr)">${cells.join('')}</div>`;
  }

  panel.classList.remove('hidden');
  paused = true;
}

function closeHudPanel(): void {
  document.getElementById('hudPanel')?.classList.add('hidden');
  if (running) paused = false;
}

// ---- 轻量通知 ----
let noticeTimer = 0;

/** 统一的短提示：拾取、任务、保存结果都走它 */
function notify(text: string, tone: 'info' | 'warn' | 'good' = 'info'): void {
  const box = document.getElementById('notice');
  if (!box) return;
  box.textContent = text;
  box.dataset.tone = tone;
  box.classList.remove('hidden');
  requestAnimationFrame(() => box.classList.add('show'));
  if (noticeTimer) window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    box.classList.remove('show');
    window.setTimeout(() => box.classList.add('hidden'), 200);
  }, 1800);
}

// ---- 探索档案中心 ----
let selectedSaveId: string | null = null;
let pendingLevelId = 'level-0';
let editingSaveId: string | null = null;

/**
 * 界面状态机。
 *
 * 这是本版所有「按钮点了没反应」的根因所在：
 * 之前每个入口各自 add/remove hidden，没有统一出口，
 * 关一个界面时另一层还盖在上面，看起来就是按钮全失效。
 *
 * 现在只有一个入口 showScreen / 一个出口 closeOverlay。
 */
const ALL_SCREENS = [
  'menu', 'saves', 'saveForm', 'confirm', 'settings', 'credits', 'layoutEditor',
] as const;
type ScreenName = (typeof ALL_SCREENS)[number] | 'none';

let currentScreen: ScreenName = 'menu';

function showScreen(id: ScreenName): void {
  for (const screen of ALL_SCREENS) {
    document.getElementById(screen)?.classList.toggle('hidden', screen !== id);
  }
  currentScreen = id;

  // 游戏进行中（id === 'none'）才显示 HUD，其余覆盖层一律让位
  const hudEl = document.getElementById('hud');
  if (hudEl) hudEl.classList.toggle('hidden', id !== 'none');
}

/** 关闭当前覆盖层，回到上一层。所有「返回 / 取消 / ✕」都走这里 */
function closeOverlay(): void {
  switch (currentScreen) {
    case 'settings':
      closeSettings();
      return;
    case 'layoutEditor':
      closeLayoutEditor(false);
      return;
    case 'confirm':
    case 'saveForm':
      showScreen('saves');
      return;
    case 'credits':
      showScreen('menu');
      return;
    case 'saves':
      if (running) showScreen('none');
      else showScreen('menu');
      return;
    default:
      if (running) showScreen('none');
      else showScreen('menu');
  }
}

function renderSaveList(): void {
  const list = document.getElementById('saveList');
  if (!list) return;

  const saves = listSaves();
  if (saves.length === 0) {
    list.innerHTML = '<p class="detail-empty" style="margin:0;font-size:11px;color:rgba(232,226,204,.3)">还没有存档</p>';
    selectSave(null);
    return;
  }

  list.innerHTML = saves
    .map((slot) => {
      const level = getLevel(slot.snapshot.levelId);
      const health = checkSaveHealth(slot.id);
      const broken = health !== 'ok' ? ' broken' : '';
      const active = slot.id === selectedSaveId ? ' active' : '';
      const badNote = health === 'corrupt' ? ' · 数据异常' : '';
      return `<button type="button" class="save-item${active}${broken}" data-save="${slot.id}">
        <b>${escapeHtml(slot.name)}</b>
        <small>${level?.code ?? 'LEVEL ?'} · ${formatPlayTime(slot.playTime)}${badNote}</small>
      </button>`;
    })
    .join('');

  list.querySelectorAll<HTMLButtonElement>('[data-save]').forEach((button) => {
    button.addEventListener('click', () => {
      selectSave(button.dataset.save ?? null);
      ensureSfx().play('click');
    });
  });

  if (!selectedSaveId || !saves.some((s) => s.id === selectedSaveId)) {
    selectSave(saves[0]!.id);
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch
  ));
}

function selectSave(id: string | null): void {
  selectedSaveId = id;
  const slot = id ? getSave(id) : null;

  document.getElementById('saveEmpty')?.classList.toggle('hidden', slot !== null);
  document.getElementById('saveBody')?.classList.toggle('hidden', slot === null);

  const buttons = ['btnEditSave', 'btnDeleteSave', 'btnContinue'] as const;
  for (const buttonId of buttons) {
    const button = document.getElementById(buttonId) as HTMLButtonElement | null;
    if (button) button.disabled = slot === null;
  }

  if (!slot) {
    renderLevelCards('levelCards', null, false);
    return;
  }

  pendingLevelId = slot.snapshot.levelId;
  renderLevelCards('levelCards', slot.snapshot.levelId, true);

  const note = document.getElementById('saveNoteText');
  if (note) note.textContent = slot.note || '—';

  const time = document.getElementById('saveTime');
  if (time) time.textContent = formatPlayTime(slot.playTime);

  const updated = document.getElementById('saveUpdated');
  if (updated) updated.textContent = formatDate(slot.updatedAt);

  const progress = document.getElementById('saveProgress');
  if (progress) {
    const steps = slot.snapshot.quest?.steps ?? [];
    const done = steps.filter((step) => step.done).length;
    progress.textContent = `${done}/${steps.length || 3}`;
  }

  renderSaveList2();
}

/** 只刷新列表高亮，避免递归 */
function renderSaveList2(): void {
  document.querySelectorAll<HTMLElement>('[data-save]').forEach((el) => {
    el.classList.toggle('active', el.dataset.save === selectedSaveId);
  });
}

function renderLevelCards(containerId: string, selected: string | null, selectable: boolean): void {
  const container = document.getElementById(containerId);
  if (!container) return;

  container.innerHTML = LEVELS.map((level) => {
    const locked = level.status !== 'open';
    const active = level.id === selected ? ' active' : '';
    const lock = locked ? ' locked' : '';
    return `<button type="button" class="level-card${active}${lock}" data-level="${level.id}" ${locked || !selectable ? 'disabled' : ''}>
      <div class="thumb" style="background:linear-gradient(160deg, ${level.tint}66, #060504)"></div>
      <b>${level.code}</b>
      <small>${level.name}</small>
    </button>`;
  }).join('');

  if (!selectable) return;
  container.querySelectorAll<HTMLButtonElement>('[data-level]').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.dataset.level;
      if (!id) return;
      const level = getLevel(id);
      if (!level || level.status !== 'open') return;
      pendingLevelId = id;
      container.querySelectorAll('.level-card').forEach((el) => el.classList.remove('active'));
      button.classList.add('active');
      ensureSfx().play('click');
    });
  });
}

function openSavesScreen(): void {
  showScreen('saves');
  selectedSaveId = null;
  renderSaveList();
}

function openSaveForm(editId: string | null): void {
  editingSaveId = editId;
  const slot = editId ? getSave(editId) : null;

  const title = document.getElementById('saveFormTitle');
  if (title) title.textContent = slot ? '编辑档案' : '创建新档案';

  const name = document.getElementById('saveName') as HTMLInputElement | null;
  if (name) name.value = slot?.name ?? `档案 ${String(listSaves().length + 1).padStart(2, '0')}`;

  const note = document.getElementById('saveNote') as HTMLInputElement | null;
  if (note) note.value = slot?.note ?? '';

  const level = slot?.snapshot.levelId ?? 'level-0';
  pendingLevelId = level;
  renderLevelCards('formLevels', level, true);

  const hint = document.getElementById('saveFormHint');
  if (hint) hint.textContent = '';

  const ok = document.getElementById('btnSaveFormOk');
  if (ok) ok.textContent = slot ? '保存并进入' : '创建并进入';

  showScreen('saveForm');
}

let confirmAction: (() => void) | null = null;

function askConfirm(text: string, action: () => void): void {
  confirmAction = action;
  const label = document.getElementById('confirmText');
  if (label) label.textContent = text;
  showScreen('confirm');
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
function bindSaveScreens(): void {
  // 统一的「返回 / 取消 / ✕」
  document.querySelectorAll('[data-overlay-close]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeOverlay();
      ensureSfx().play('click');
    });
  });

  // 新建
  document.getElementById('btnNewSave')?.addEventListener('click', () => {
    openSaveForm(null);
    ensureSfx().play('click');
  });

  // 编辑
  document.getElementById('btnEditSave')?.addEventListener('click', () => {
    if (selectedSaveId) openSaveForm(selectedSaveId);
  });

  // 删除（二次确认）
  document.getElementById('btnDeleteSave')?.addEventListener('click', () => {
    if (!selectedSaveId) return;
    const slot = getSave(selectedSaveId);
    askConfirm(`确定删除「${slot?.name ?? '这份档案'}」吗？`, () => {
      if (selectedSaveId) deleteSave(selectedSaveId);
      selectedSaveId = null;
      renderSaveList();
      showScreen('saves');
      ensureSfx().play('toggle');
    });
  });

  // 继续探索
  document.getElementById('btnContinue')?.addEventListener('click', () => {
    if (!selectedSaveId) return;
    const slot = getSave(selectedSaveId);
    if (!slot) {
      askConfirm('这份档案已损坏，无法读取。', () => showScreen('saves'));
      return;
    }
    showScreen('menu');
    void begin(slot);
  });

  // 表单
  document.getElementById('btnSaveFormCancel')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeOverlay();
    ensureSfx().play('click');
  });

  document.getElementById('btnSaveFormOk')?.addEventListener('click', () => {
    const name = (document.getElementById('saveName') as HTMLInputElement | null)?.value ?? '';
    const note = (document.getElementById('saveNote') as HTMLInputElement | null)?.value ?? '';
    const hint = document.getElementById('saveFormHint');

    if (!name.trim()) {
      if (hint) hint.textContent = '档案名称不能为空';
      return;
    }

    const levelInfo = getLevel(pendingLevelId);
    if (!levelInfo || levelInfo.status !== 'open') {
      if (hint) hint.textContent = '这张地图还没开放';
      return;
    }

    if (editingSaveId) {
      updateSave(editingSaveId, { name: name.trim(), note: note.trim() });
      selectedSaveId = editingSaveId;
      renderSaveList();
      showScreen('saves');
      ensureSfx().play('toggle');
      return;
    }

    const seed = (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0;
    const slot = createSave({
      name,
      note,
      seed,
      levelId: pendingLevelId,
      snapshot: {
        seed,
        levelId: pendingLevelId,
        player: { x: 0, z: 0, yaw: 0, pitch: 0 },
        inventory: { slots: [null, null, null, null, null], selected: 0 },
        torch: { on: true, charge: 1 },
        quest: { id: 'level0-main', steps: [] },
        archives: [],
      },
    });

    if (!slot) {
      if (hint) hint.textContent = '存档写入失败，请检查存储空间';
      return;
    }

    selectedSaveId = slot.id;
    showScreen('menu');
    void begin(slot);
  });

  // 布局编辑
  document.getElementById('btnLayoutEdit')?.addEventListener('click', () => {
    const editing = !layoutEditing;
    setLayoutEditing(editing);
    const button = document.getElementById('btnLayoutEdit');
    if (button) button.textContent = editing ? '完成' : '自定义按键';
  });
  document.getElementById('btnLayoutDone')?.addEventListener('click', () => {
    setLayoutEditing(false);
    const button = document.getElementById('btnLayoutEdit');
    if (button) button.textContent = '自定义按键';
  });
  document.getElementById('btnLayoutReset')?.addEventListener('click', () => {
    layout = resetLayout();
    applyLayout(layout);
  });

  // 确认框
  document.getElementById('btnConfirmCancel')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    confirmAction = null;
    closeOverlay();
    ensureSfx().play('click');
  });
  document.getElementById('btnConfirmOk')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const action = confirmAction;
    confirmAction = null;
    try {
      action?.();
    } catch (error) {
      logError('confirm-action', error);
      notify('操作失败，已记录日志', 'warn');
    }
    closeOverlay();
  });
}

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

    if (panel === 'archive') {
      openArchive();
      return;
    }
    if (panel === 'bag') {
      if (hudSession.grid) openHudPanel('bag', { inventory: hudSession.inventory, grid: hudSession.grid, player: hudSession.player, props: hudSession.props });
      return;
    }
    if (panel === 'map') {
      if (hudSession.grid) openHudPanel('map', { inventory: hudSession.inventory, grid: hudSession.grid, player: hudSession.player, props: hudSession.props });
      return;
    }
    if (panel === 'quest') {
      applyHudMode(hudMode === 'immersive' ? 'full' : hudMode);
      return;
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
  const top = document.getElementById('hudTop');
  if (top) top.style.display = debugMode ? '' : 'none';
  const perf = document.getElementById('hudPerf');
  perf?.classList.toggle('hidden', !debugMode);
  const state = document.getElementById('hudState');
  if (state) state.classList.toggle('hidden', !debugMode);
  const fps = document.getElementById('hudFps');
  if (fps) fps.classList.toggle('hidden', !debugMode);

  // 开关本身的状态反馈
  const toggle = document.getElementById('btnDebugToggle');
  toggle?.classList.toggle('on', debugMode);
  toggle?.setAttribute('aria-pressed', String(debugMode));
  const text = document.getElementById('debugStateText');
  if (text) text.textContent = debugMode ? '开启' : '关闭';

  refreshDebugReadout();
}

let frameTimeMs = 0;

/** 开发者面板里的实时读数 */
function refreshDebugReadout(): void {
  const box = document.getElementById('debugReadout');
  if (!box) return;
  if (!debugMode) {
    box.textContent = '调试信息已关闭';
    return;
  }
  box.textContent =
    `FPS       ${fpsSample.toFixed(0)}\n` +
    `帧耗时    ${frameTimeMs.toFixed(1)} ms\n` +
    `渲染      ${settings.quality} · ${bakeSizeUsed}px · 贴图 ${textureMemoryMB.toFixed(0)}MB\n` +
    `烘焙      ${lastBakeMs}ms\n` +
    `HUD 模式  ${hudMode}\n` +
    `实体      ${entityDebugText}\n` +
    `—— 最近错误 ——\n${formatErrors(5)}`;
}

let fpsSample = 0;
let entityDebugText = '未生成';

function markSettingsChanged(): void {
  saveSettings();
  const state = document.getElementById('settingsSaveState');
  if (state) {
    state.textContent = '已保存';
    state.classList.add('saved');
    window.setTimeout(() => {
      state.textContent = '';
      state.classList.remove('saved');
    }, 1400);
  }
}

function persistSettings(): void {
  saveSettings();
  markSettingsChanged();
  notify('设置已保存');
  closeSettings();
}

function syncSettingsUi(): void {
  const qualityGroup = document.getElementById('qualityGroup');
  qualityGroup?.querySelectorAll<HTMLButtonElement>('button[data-quality]').forEach((button) => {
    button.classList.toggle('active', button.dataset.quality === settings.quality);
  });

  const fpsGroup = document.getElementById('fpsGroup');
  fpsGroup?.querySelectorAll<HTMLButtonElement>('button[data-fps]').forEach((button) => {
    button.classList.toggle('active', Number(button.dataset.fps) === settings.fpsCap);
  });

  const sensitivity = document.getElementById('sensitivity') as HTMLInputElement | null;
  const volumeInput = document.getElementById('volume') as HTMLInputElement | null;
  const musicInput = document.getElementById('musicVolume') as HTMLInputElement | null;

  if (sensitivity) sensitivity.value = String(Math.round(settings.sensitivity));
  if (volumeInput) volumeInput.value = String(Math.round(settings.volume * 100));
  if (musicInput) musicInput.value = String(Math.round(settings.musicVolume * 100));

  const sv = document.getElementById('sensitivityValue');
  const vv = document.getElementById('volumeValue');
  const mv = document.getElementById('musicVolumeValue');
  if (sv) sv.textContent = `${Math.round(settings.sensitivity)}%`;
  if (vv) vv.textContent = `${Math.round(settings.volume * 100)}%`;
  if (mv) mv.textContent = `${Math.round(settings.musicVolume * 100)}%`;

  const toggle = document.getElementById('btnDebugToggle');
  toggle?.classList.toggle('on', debugMode);
  toggle?.setAttribute('aria-pressed', String(debugMode));
  const ds = document.getElementById('debugStateText');
  if (ds) ds.textContent = debugMode ? '开启' : '关闭';
}

function bindSettings(): void {
  const panel = document.getElementById('settings');
  if (!panel) return;

  const sensitivity = document.getElementById('sensitivity') as HTMLInputElement | null;
  const volumeInput = document.getElementById('volume') as HTMLInputElement | null;
  const musicInput = document.getElementById('musicVolume') as HTMLInputElement | null;

  syncSettingsUi();

  // 分类切换
  document.getElementById('settingsNav')?.addEventListener('click', (event) => {
    const tab = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-tab]');
    if (!tab) return;
    const name = tab.dataset.tab;
    document.querySelectorAll('#settingsNav .ui-tab').forEach((el) => el.classList.remove('active'));
    tab.classList.add('active');
    document.querySelectorAll('#settingsPanels .ui-panel').forEach((el) => {
      el.classList.toggle('active', (el as HTMLElement).dataset.panel === name);
    });
    if (name === 'dev') refreshDebugReadout();
    ensureSfx().play('click');
  });

  // 画质
  document.getElementById('qualityGroup')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-quality]');
    if (!button?.dataset.quality) return;
    settings.quality = button.dataset.quality as QualityLevel;
    syncSettingsUi();
    markSettingsChanged();
  });

  // 帧率上限
  document.getElementById('fpsGroup')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-fps]');
    if (!button) return;
    settings.fpsCap = Number(button.dataset.fps) || 60;
    syncSettingsUi();
    markSettingsChanged();
  });

  // 滑块
  sensitivity?.addEventListener('input', () => {
    settings.sensitivity = Number(sensitivity.value) || 100;
    syncSettingsUi();
    markSettingsChanged();
  });

  volumeInput?.addEventListener('input', () => {
    settings.volume = (Number(volumeInput.value) || 0) / 100;
    sfx?.setVolume(settings.volume);
    ambient?.setVolume(settings.volume);
    syncSettingsUi();
    markSettingsChanged();
  });

  musicInput?.addEventListener('input', () => {
    settings.musicVolume = (Number(musicInput.value) || 0) / 100;
    music?.setVolume(settings.musicVolume);
    syncSettingsUi();
    markSettingsChanged();
  });

  // 开发者开关
  document.getElementById('btnDebugToggle')?.addEventListener('click', () => {
    debugMode = !debugMode;
    applyDebugUi();
    syncSettingsUi();
    markSettingsChanged();
    ensureSfx().play('toggle');
  });

  // 编辑布局
  document.getElementById('btnLayoutEdit')?.addEventListener('click', () => {
    openLayoutEditor();
  });

  // 右上角 ✕ 与底部完成，都走统一出口
  document.getElementById('btnCloseSettings')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    persistSettings();
  });
  document.getElementById('btnCloseSettings2')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    persistSettings();
  });

  document.getElementById('btnClearLog')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    clearErrors();
    refreshDebugReadout();
    notify('错误日志已清空', 'good');
  });

  document.getElementById('btnSettingsReset')?.addEventListener('click', () => {
    settings.quality = 'high';
    settings.sensitivity = 100;
    settings.volume = 0.85;
    settings.musicVolume = 1;
    settings.fpsCap = 120;
    debugMode = false;
    syncSettingsUi();
    applyDebugUi();
    persistSettings();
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

/**
 * 关闭设置。**不再依赖 inGameSettings** ——
 * 之前主菜单打开设置时 inGameSettings 是 false，函数第一行就 return，
 * 于是 ✕、「完成」、「恢复默认」三个按钮全部表现为「点了没反应」。
 */
function closeSettings(): void {
  document.getElementById('settings')?.classList.add('hidden');

  if (inGameSettings) {
    inGameSettings = false;
    paused = false;
    showScreen('none');
  } else {
    showScreen('menu');
  }
}

/** 兼容旧调用名 */
function closeSettingsInGame(): void {
  closeSettings();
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
  showMenuScreen('THE BACKROOMS', '继续游戏', '档案已保存。');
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
    if (action === 'resume') {
      if (running) return;
      const id = selectedSaveId;
      const slot = id ? getSave(id) : listSaves()[0];
      if (slot) void begin(slot);
      else openSavesScreen();
      return;
    }

    if (action === 'start') {
      if (running) return;
      // 先进入探索档案中心，不再直接进 Level 0
      openSavesScreen();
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

installGlobalErrorHook();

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
  document.getElementById('btnHudPanelClose')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeHudPanel();
  });
  bindSaveScreens();
  bindLayoutDrag();
  bindLayoutEditorControls();

  applyHudMode(hudMode);
  document.getElementById('btnHudMode')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    toggleHudModePanel();
    ensureSfx().play('click');
  });

  document.getElementById('btnSettingsMini')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openSettingsInGame();
  });

  document.getElementById('hudModePanel')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-mode]');
    if (!button) return;
    const mode = button.dataset.mode as HudMode | undefined;
    if (!mode) return;
    event.preventDefault();
    event.stopPropagation();
    applyHudMode(mode);
    toggleHudModePanel();
    notify(mode === 'full' ? 'HUD：完整模式' : mode === 'compact' ? 'HUD：折叠模式' : 'HUD：沉浸模式');
    ensureSfx().play('toggle');
  });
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
