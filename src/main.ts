import { loadSanity, restoreSanity, stepSanity } from './logic/sanity';
import { createSanityOverlay } from './render/sanityOverlay';
import { createAudio } from './audio/rig';
import { createInput } from './input/touch';
import { stepEntity, type EntityState } from './logic/entity';
import { createEncounter, type PreviousEncounter } from './logic/encounter';
import { createNightmare } from './logic/nightmare';
import { CELL_SIZE_METERS, generate, isWalkable, spawnYaw, type MazeGrid } from './logic/maze';
import { createPlayer, DEFAULT_PLAYER_CONFIG, stepPlayer } from './logic/player';
import { createMusic, type MusicPlayer } from './audio/music';
import { createAmbient, type Ambient } from './audio/samples';
import { createSfx, type Sfx } from './audio/sfx';
import { createMenuScene, type MenuScene } from './render/menuScene';
import type { WebGLRenderer } from 'three';
import { bakeLibrary, disposeBakedLibrary, estimateTextureMemory, type BakedLibrary } from './render/bakeTextures';
import {
  DRAGGABLE, applyLayout, inspectLayout, loadLayout, normalizeLayout,
  saveLayout, type LayoutMap,
} from './input/layout';
import { InteractRegistry, type Interactable } from './logic/interact';
import {
  addItem, createInventory, createTorch, cycleSlot, dropSelected, selectedItem, selectSlot,
  ITEMS, type InventoryState, type ItemStack, type TorchState,
} from './logic/inventory';
import { createLevel, reachableCells, validateLevel, type LevelDef } from './logic/level';
import { clearErrors, formatErrors, installGlobalErrorHook, logError } from './logic/log';
import { QuestLog } from './logic/quest';
import { LEVELS, getLevel, openLevels, questIdFor } from './logic/levels';
import {
  checkSaveHealth, createSave, deleteSave, formatDate, formatPlayTime,
  getSave, listSaves, setActiveSave, updateSave, type SaveSlot,
} from './logic/save';
import { createWorld, type WorldRender } from './render/world';
import { QUALITY_PRESETS, type ImageSharpness, type QualityLevel, type ShadowQuality } from './render/quality';
import { canEnterHideSpot, hideTransitionPose, hideViewYaw, NICHE_EYE_HEIGHT, type HideSpot } from './logic/hiding';
import { GRAB_DURATION } from './render/grab';
import { createDeathTape } from './render/deathTape';
import { createRenderDevice } from './render/device';
import { countWalls, type SoundEvent } from './logic/hearing';

const params = new URLSearchParams(location.search);

interface Settings {
  quality: QualityLevel;
  shadows: ShadowQuality;
  sensitivity: number; // 30–200 percent
  volume: number; // 0 ~ 1
  musicVolume: number; // 0 ~ 1
  sharpness: ImageSharpness;
  soundDirection: boolean;
  /** 帧率上限，30 / 60 / 90 / 120 */
  fpsCap: number;
}

const SETTINGS_KEY = 'backrooms.settings.v1';

const FPS_CAPS = [30, 60, 90, 120];

function boundedSetting(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function loadSettings(): Settings {
  const fallback: Settings = {
    quality: 'high', shadows: 'auto', sensitivity: 100, volume: 0.85, musicVolume: 1, fpsCap: 120,
    sharpness: 'soft', soundDirection: false,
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
      shadows: parsed.shadows === 'low' || parsed.shadows === 'medium' || parsed.shadows === 'high' ? parsed.shadows : 'auto',
      sensitivity: boundedSetting(parsed.sensitivity, fallback.sensitivity, 30, 200),
      volume: boundedSetting(parsed.volume, fallback.volume, 0, 1),
      musicVolume: boundedSetting(parsed.musicVolume, fallback.musicVolume, 0, 1),
      sharpness: parsed.sharpness === 'sharp' || parsed.sharpness === 'standard' || parsed.sharpness === 'soft' ? parsed.sharpness : fallback.sharpness,
      soundDirection: typeof parsed.soundDirection === 'boolean' ? parsed.soundDirection : fallback.soundDirection,
      fpsCap: FPS_CAPS.includes(parsed.fpsCap ?? 0) ? parsed.fpsCap! : fallback.fpsCap,
    };
  } catch {
    return fallback;
  }
}

const settings = loadSettings();

function saveSettings(): boolean {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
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
const lobby = openLevels()[0]!;
const MAP_W = readInteger('w', lobby.size.w, 16, 80);
const MAP_H = readInteger('h', lobby.size.h, 16, 80);

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const menu = document.querySelector<HTMLElement>('#menu')!;
const hud = document.querySelector<HTMLElement>('#hud')!;
const hudFps = document.querySelector<HTMLElement>('#hudFps')!;
const hudState = document.querySelector<HTMLElement>('#hudState')!;
const soundDirection = document.querySelector<HTMLElement>('#soundDirection');
const tip = document.querySelector<HTMLElement>('#bootTip')!;
const meta = document.querySelector<HTMLElement>('#meta')!;
const errorBox = document.querySelector<HTMLElement>('#err')!;

// 只在地图生成并通过校验后赋值；失败分支直接 return，不存在读到空值的路径。
// 用明确赋值断言而非 `| null`：阶段2 把生成逻辑改成循环重试后，
// TypeScript 无法再收窄这两个模块级变量，会导致下游到处报 using-possibly-null。
let grid!: MazeGrid;
let level!: LevelDef;
let running = false;
let exitCurrent: (() => boolean) | null = null;
let pauseGameAudio: ((paused: boolean) => void) | null = null;
let menuScene: MenuScene | null = null;
let menuRaf = 0;
let music: MusicPlayer | null = null;

let sfx: Sfx | null = null;
let ambient: Ambient | null = null;
let resetGameInput: (() => void) | null = null;
let updateGameSensitivity: ((sensitivity: number) => void) | null = null;
let updateGameVolume: ((volume: number) => void) | null = null;
let applyGameQuality: ((quality: QualityLevel) => Promise<void>) | null = null;
let activeQuality: QualityLevel | null = null;
let applyGameShadows: ((value: ShadowQuality) => void) | null = null;
let applyGameSharpness: ((value: ImageSharpness) => void) | null = null;
let deathSaveId: string | null = null;
let stopDeathPlayback: (() => void) | undefined;

function showError(stage: string, error: unknown): void {
  showMenuScreen(stage, '重新加载', '画面无法启动。下面这行是具体原因。');
  errorBox.textContent = error instanceof Error ? error.message : String(error);
  errorBox.classList.add('show');
}

function showMenuScreen(heading: string, buttonText: string, tipText: string): void {
  showScreen('menu');
  const title = menu.querySelector('h1')!;
  const first = menu.querySelector<HTMLButtonElement>('[data-action="start"]')!;
  title.textContent = heading;
  first.textContent = buttonText;
  tip.textContent = tipText;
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

let textureMemoryMB = 0;
let lastBakeMs = 0;
let debugMode = false;

/** 侧栏按钮要用的当前会话数据，begin() 里赋值 */
const hudSession: {
  inventory: InventoryState;
  player: { x: number; z: number };
  props: LevelDef['props'];
  archives: ReadonlySet<string>;
  grid: MazeGrid | null;
  selectSlot: (index: number) => void;
  useSupply: () => 'battery' | 'almond_water' | null;
  canUseWater: () => boolean;
  getTorchCharge: () => number;
} = {
  inventory: { slots: [null, null, null, null, null], selected: 0 },
  player: { x: 0, z: 0 },
  props: [],
  archives: new Set(),
  grid: null,
  selectSlot: () => {},
  useSupply: () => null,
  canUseWater: () => false,
  getTorchCharge: () => 0,
};
let bakeSizeUsed = 0;
const MATERIAL_LABELS: Record<string, string> = { wall: '墙纸', carpet: '地毯', ceiling: '吊顶', lamp: '灯罩' };

function showLoading(stage: string, progress: number): void {
  const panel = document.getElementById('loading');
  const stageLabel = document.getElementById('loadingStage');
  const pct = document.getElementById('loadingPct');
  const bar = document.getElementById('loadingBar');
  if (!panel) return;
  if (stageLabel) stageLabel.textContent = stage;
  if (pct) pct.textContent = `${Math.round(progress * 100)}%`;
  if (bar) bar.style.width = `${Math.round(progress * 100)}%`;
}

let currentSaveId: string | null = null;
const recentDefeats = new Map<string, PreviousEncounter>();

async function begin(slot: SaveSlot | null = null): Promise<void> {
  if (running) return;

  // 用存档里的种子重建地图，保证读档后是同一张图
  let seed = slot?.snapshot.seed ?? SEED;
  const selectedLevel = slot ? getLevel(slot.snapshot.levelId) : lobby;
  if (!selectedLevel || selectedLevel.status !== 'open') {
    showError('关卡无法进入', new Error('这份档案的地图尚未开放。'));
    return;
  }
  const map = selectedLevel;
  const questId = questIdFor(map);
  const size = map.style === 'lobby' ? { w: MAP_W, h: MAP_H } : map.size;
  const requiredObjectiveIds = ['breaker-1', 'breaker-2', 'mains', 'exit'];
  let validation: ReturnType<typeof validateLevel> = { ok: false, problems: ['尚未生成地图'] };
  let missingObjectiveIds: string[] = [...requiredObjectiveIds];
  let generationAttempts = 0;
  for (; generationAttempts < 4; generationAttempts += 1) {
    grid = generate(seed, size, map.style);
    level = createLevel(grid, grid.spawn.x, grid.spawn.y, map, seed);
    validation = validateLevel(grid, grid.spawn.x, grid.spawn.y, level);
    const propIds = new Set(level.props.map((prop) => prop.id));
    missingObjectiveIds = requiredObjectiveIds.filter((id) => !propIds.has(id));
    if (validation.ok && missingObjectiveIds.length === 0) break;
    // Deterministic retry: if a rare layout cannot place every objective, keep the result reproducible.
    if (generationAttempts < 3) {
      seed = (Math.imul(seed ^ (0x9e3779b9 + generationAttempts), 1664525) + 1013904223) >>> 0;
    }
  }
  const activeGridForValidation = grid!;
  const levelForValidation = level!;
  const reachableObjectiveCells = reachableCells(activeGridForValidation, activeGridForValidation.spawn.x, activeGridForValidation.spawn.y);
  const objectiveDiagnostics = levelForValidation.props
    .filter((prop) => requiredObjectiveIds.includes(prop.id))
    .map((prop) => {
      const gx = Math.floor(prop.x / CELL_SIZE_METERS);
      const gy = Math.floor(prop.z / CELL_SIZE_METERS);
      return {
        id: prop.id,
        kind: prop.kind,
        x: Number(prop.x.toFixed(2)),
        z: Number(prop.z.toFixed(2)),
        cell: `${gx},${gy}`,
        reachable: reachableObjectiveCells.has(`${gx},${gy}`),
        wall: prop.wall ? `${prop.wall.dx},${prop.wall.dz}` : 'none',
      };
    });
  console.info('[THE BACKROOMS] 任务物件生成诊断', {
    level: map.id, seed, size, attempts: generationAttempts + 1,
    valid: validation.ok, missing: missingObjectiveIds, problems: validation.problems,
  });
  console.table(objectiveDiagnostics);
  if (!validation.ok || missingObjectiveIds.length > 0) {
    showError('关卡生成失败', new Error([...validation.problems, ...missingObjectiveIds.map((id) => `缺少任务物件：${id}`)].join('；')));
    return;
  }


  running = true;
  currentSaveId = slot?.id ?? null;
  setActiveSave(currentSaveId);
  showScreen('loading');
  const activeGrid = grid;

  stopMenuScene();
  music?.setActive(false);
  music?.halt();
  errorBox.classList.remove('show');
  errorBox.textContent = '';

  const quests = new QuestLog(level.quests);
  const inventory = createInventory();
  const archives = new Set(Array.isArray(slot?.snapshot.archives) ? slot.snapshot.archives : []);
  const torch: TorchState = createTorch();
  const registry = new InteractRegistry();

  hudSession.inventory = inventory;
  hudSession.archives = archives;
  hudSession.props = level.props;
  hudSession.grid = activeGrid;

  hudSession.getTorchCharge = () => torch.charge;

  const propState = new Map<string, 'idle' | 'active' | 'open'>();
  const remainingLoot = new Map<string, readonly ItemStack[]>();
  let powered = false;
  let cleared = false;
  const interactionSounds: SoundEvent[] = [];
  let interactTick = 0;
  let currentTarget: ReturnType<InteractRegistry['update']> = null;
  // 这次游戏会话的所有监听器都挂在它上面，退出时一次性清干净
  const session = new AbortController();
  const sig = session.signal;

  const player = createPlayer(grid);
  hudSession.player = player;
  const encounterKey = `${slot?.id ?? 'quick'}:${map.id}:${seed}`;
  const encounter = createEncounter(activeGrid, seed, recentDefeats.get(encounterKey), Math.random,
    map.id === 'level-0' ? 'bacteria' : 'wanderer');
  const nightmare = createNightmare(activeGrid);
  const sanityCanvas = document.querySelector<HTMLCanvasElement>('#sanityOverlay')!;
  const sanityOverlay = createSanityOverlay(sanityCanvas);
  const sanityBar = document.getElementById('sanityBar')!;
  let sanity = loadSanity(slot?.snapshot.sanity);
  let wasLost = false;
  let sanityPercent = -1;

  function refreshSanity(): void {
    const percent = Math.ceil(sanity * 100);
    if (percent === sanityPercent) return;
    sanityPercent = percent;
    sanityBar.style.width = `${percent}%`;
    sanityBar.parentElement?.setAttribute('aria-valuenow', String(percent));
  }
  refreshSanity();
  let entity: EntityState | undefined;
  canvas.dataset.encounter = 'protected';
  entityDebugText = '出生保护 · 60s';
  document.getElementById('hudLevel')!.textContent = level.name;
  let initializedWorld: WorldRender | undefined;
  let exitTimer = 0;
  const timers = new Set<number>();
  function later(action: () => void, delay: number): number {
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      if (!sig.aborted) action();
    }, delay);
    timers.add(timer);
    return timer;
  }
  sig.addEventListener('abort', () => timers.forEach((timer) => window.clearTimeout(timer)));

  let bakedLibrary: BakedLibrary | undefined;
  let renderer: WebGLRenderer | undefined;
  let glContext: WebGL2RenderingContext | undefined;
  const initialQuality = settings.quality;

  async function loadMaterials(device: WebGLRenderer, selected: QualityLevel): Promise<BakedLibrary> {
    const size = Math.min(QUALITY_PRESETS[selected].textureSize, device.capabilities.maxTextureSize);
    showLoading('准备材质…', 0);
    const started = performance.now();
    const result = await bakeLibrary({
      renderer: device,
      size,
      signal: sig,
      onProgress: (done, total, material) => {
        showLoading(`正在准备${MATERIAL_LABELS[material] ?? material}（${done}/${total}）`, done / total);
      },
    });
    lastBakeMs = Math.round(performance.now() - started);
    bakeSizeUsed = size;
    textureMemoryMB = estimateTextureMemory(result);
    return result;
  }

  try {
    glContext = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | undefined;

    if (!glContext) throw new Error('当前设备不支持 WebGL 2');

    renderer = createRenderDevice(canvas, glContext);
    bakedLibrary = await loadMaterials(renderer, initialQuality);
    showLoading('正在构建场景…', 1);

    initializedWorld = createWorld({
      canvas,
      grid,
      quality: QUALITY_PRESETS[initialQuality],
      shadows: settings.shadows,
      style: map.style,
      renderer,
      context: glContext,
      library: bakedLibrary,
      props: level.props,
      hideSpots: level.hideSpots,
    });
    initializedWorld.setSharpness(settings.sharpness);
    const missingObjectiveViews = requiredObjectiveIds.filter((id) => !initializedWorld!.hasProp(id));
    if (missingObjectiveViews.length > 0) {
      throw new Error(`任务物件已生成但未能加入场景：${missingObjectiveViews.join('、')}`);
    }
    console.info('[THE BACKROOMS] 任务物件场景挂载完成', {
      required: requiredObjectiveIds,
      attached: requiredObjectiveIds.every((id) => initializedWorld!.hasProp(id)),
    });
    initializedWorld.render(player, 0, 0, entity, 0);
    activeQuality = initialQuality;
  } catch (error) {
    session.abort();
    if (initializedWorld) initializedWorld.dispose();
    else renderer?.dispose();
    if (bakedLibrary) disposeBakedLibrary(bakedLibrary);
    hudSession.grid = null;
    running = false;
    showError('场景启动失败', error);
    return;
  }

  const world = initializedWorld;
  const isNightmareLit = ({ x, z }: { x: number; z: number }): boolean => world.isNightmareLit(x, z, player, yaw, pitch);
  applyGameShadows = world.setShadows;
  applyGameSharpness = world.setSharpness;
  const device = renderer;
  applyGameQuality = async (selected) => {
    if (!device || selected === activeQuality || sig.aborted) return;
    const previousQuality = activeQuality!;
    const previous = bakedLibrary!;
    const previousStats = [lastBakeMs, bakeSizeUsed, textureMemoryMB] as const;
    let replacement: BakedLibrary | undefined;
    try {
      // Release old GPU allocations during the bake. Their decoded bitmaps remain
      // available for recovery until the new pipeline completes its first render.
      for (const material of Object.values(previous)) {
        material.albedo.dispose();
        material.normal.dispose();
        material.roughness.dispose();
      }
      replacement = await loadMaterials(device, selected);
      sig.throwIfAborted();
      world.setQuality(QUALITY_PRESETS[selected], replacement);
      world.render(player, yaw, pitch, sanity === 0 ? undefined : entity, 0, 0, hideBlend);
      bakedLibrary = replacement;
      replacement = undefined;
      disposeBakedLibrary(previous);
      activeQuality = selected;
      updatePerformanceLabel();
    } catch (error) {
      if (replacement) disposeBakedLibrary(replacement);
      if (sig.aborted) return;
      [lastBakeMs, bakeSizeUsed, textureMemoryMB] = previousStats;
      // Texture.dispose frees GPU storage. Increment the version before re-upload.
      for (const material of Object.values(previous)) {
        material.albedo.needsUpdate = true;
        material.normal.needsUpdate = true;
        material.roughness.needsUpdate = true;
      }
      world.setQuality(QUALITY_PRESETS[previousQuality], previous);
      settings.quality = previousQuality;
      syncSettingsUi();
      saveSettings();
      logError('画质切换', error);
      notify('无法应用新画质，已恢复原档位', 'warn');
    }
  };

  // 进入游戏后连续校正几次尺寸，修「要切前后台才恢复比例」
  [0, 60, 200, 600].forEach((delay) => later(resize, delay));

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
          return quests.isStepDone(questId, 'breakers') ? '拉下总闸' : '总闸没有电';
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
          quests.advance(questId, 'breakers');
          audio.cue('switch');
          interactionSounds.push({ x: def.x, z: def.z, kind: 'switch', intensity: 0.72 });
          return true;
        }

        if (def.kind === 'mains') {
          if (!quests.isStepDone(questId, 'breakers')) { audio.cue('blocked'); return false; }
          if (propState.get(def.id) === 'active') return false;
          setProp(def.id, 'active');
          powered = true;
          world.setPowered(true);
          quests.complete(questId, 'mains');
          // 供电恢复会惊动实体
          if (entity) {
            entity.mode = 'investigate';
            entity.alert = Math.max(entity.alert, 0.6);
          }
          audio.cue('power');
          interactionSounds.push({ x: def.x, z: def.z, kind: 'impact', intensity: 0.9 });
          return true;
        }

        if (def.kind === 'exit') {
          if (!powered) { audio.cue('blocked'); return false; }
          setProp(def.id, 'open');
          amb.door();
          audio.cue('door');
          interactionSounds.push({ x: def.x, z: def.z, kind: 'door', intensity: 0.85 });
          if (!cleared) {
            cleared = true;
            quests.complete(questId, 'escape');
            exitTimer = later(finishLevel, 900);
          }
          return true;
        }

        const loot = remainingLoot.get(def.id) ?? def.loot ?? [];
        if (loot.length === 0) {
          setProp(def.id, 'open');
          audio.cue('locker');
          notify('柜子是空的', 'warn');
          return true;
        }

        const gained: string[] = [];
        const pending: ItemStack[] = [];
        for (const entry of loot) {
          const added = addItem(inventory, entry.id, entry.count);
          if (added > 0) gained.push(`${ITEMS[entry.id].name}${added > 1 ? ` ×${added}` : ''}`);
          if (added < entry.count) pending.push({ id: entry.id, count: entry.count - added });
        }

        if (pending.length) {
          if (gained.length) remainingLoot.set(def.id, pending);
          notify(gained.length ? `获得 ${gained.join('、')}。剩余物品留在原处` : '背包已满，物品仍在原处', 'warn');
        } else {
          remainingLoot.delete(def.id);
          setProp(def.id, 'open');
          notify(`获得 ${gained.join('、')}`, 'good');
        }

        if (gained.length) {
          if (def.kind === 'archive') archives.add(def.id);
          audio.cue(def.kind === 'archive' ? 'paper' : 'locker');
          if (def.kind === 'locker') interactionSounds.push({ x: def.x, z: def.z, kind: 'door', intensity: 0.48 });
        }
        return gained.length > 0;
      },
    };
    registry.add(item);
  }

  // ---- HUD 刷新 ----
  const questList = document.getElementById('questList');
  const questCount = document.getElementById('questCount');
  const hotbar = hud.querySelector('.hud-hotbar');
  const interactBtn = document.getElementById('btnInteract');
  const interactLabel = document.getElementById('interactLabel');
  if (interactLabel) interactLabel.textContent = '交互';
  interactBtn?.classList.remove('on');
  interactBtn?.setAttribute('aria-label', '交互');
  const torchMeter = document.getElementById('torchMeter');

  function refreshQuestUi(): void {
    const state = quests.get(questId);
    if (!state || !questList) return;

    const summary = quests.summary(questId);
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

  interactBtn?.addEventListener('click', () => {
    if (currentScreen !== 'none' || dying > 0) return;
    const label = registry.trigger();
    if (label) refreshHotbar();
    else if (!registry.target) audio.cue('empty');
  }, { capture: true, signal: sig });

  function refreshQuestMini(): void {
    const box = document.getElementById('questMini');
    if (!box) return;
    const current = quests.currentStep(questId);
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
  hotbar?.querySelectorAll<HTMLButtonElement>('[data-hot]').forEach((button) => {
    button.addEventListener('click', () => {
      cycleSlot(inventory, button.dataset.hot === 'next' ? 1 : -1);
      refreshHotbar();
      ensureSfx().play('click');
    }, { capture: true, signal: sig });
  });

  hudSession.selectSlot = (index) => {
    selectSlot(inventory, index);
    refreshHotbar();
  };
  hudSession.canUseWater = () => player.stamina < 1 || sanity < 1;
  hudSession.useSupply = () => {
    const stack = selectedItem(inventory);
    if (stack?.id === 'battery' && torch.charge < 1) {
      torch.charge = Math.min(1, torch.charge + 0.5);
      audio.cue('battery');
      refreshTorch();
    } else if (stack?.id === 'almond_water' && hudSession.canUseWater()) {
      player.stamina = Math.min(1, player.stamina + 0.45);
      sanity = restoreSanity(sanity);
      refreshSanity();
      refreshStamina();
    } else return null;
    stack.count -= ITEMS[stack.id].consume;
    if (stack.count === 0) dropSelected(inventory);
    refreshHotbar();
    return stack.id;
  };
  hotbar?.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((button) => {
    button.addEventListener('click', () => hudSession.selectSlot(Number(button.dataset.slot)), { signal: sig });
  });

  // ---- 存档：读档恢复 + 定时自动保存 ----
  let restoredPosition = false;
  if (slot) {
    const snap = slot.snapshot;
    // 恢复玩家位置（只在可达格上才用）
    const gx = Math.floor(snap.player.x / CELL_SIZE_METERS);
    const gy = Math.floor(snap.player.z / CELL_SIZE_METERS);
    if (isWalkable(activeGrid, gx, gy) && (snap.player.x !== 0 || snap.player.z !== 0)) {
      player.x = snap.player.x;
      player.z = snap.player.z;
      restoredPosition = true;
    }
    // 恢复背包与手电
    for (let i = 0; i < inventory.slots.length; i += 1) {
      const slotData = snap.inventory?.slots?.[i] ?? null;
      inventory.slots[i] = slotData && Object.hasOwn(ITEMS, slotData.id) &&
        Number.isSafeInteger(slotData.count) && slotData.count > 0 ? { ...slotData } : null;
    }
    selectSlot(inventory, snap.inventory?.selected ?? 0);
    if (snap.torch && Number.isFinite(snap.torch.charge)) {
      torch.charge = Math.max(0, Math.min(1, snap.torch.charge));
      torch.on = snap.torch.on === true && torch.charge > 0;
    }
    // 恢复任务进度
    for (const step of Array.isArray(snap.quest?.steps) ? snap.quest.steps : []) {
      if (!step || typeof step.id !== 'string') continue;
      if (step.done) quests.complete(snap.quest.id, step.id);
      else if (step.progress > 0) quests.advance(snap.quest.id, step.id, step.progress);
    }
    const savedBreakers = quests.get(questId)?.steps.find((step) => step.def.id === 'breakers')?.progress ?? 0;
    const breakerIds = level.props.filter((prop) => prop.kind === 'breaker').map((prop) => prop.id);
    const progressFallback = new Set(breakerIds.slice(0, savedBreakers));
    const activeBreakers = breakerIds.filter((id) =>
      snap.propStates?.[id] === 'active' ||
      (snap.propStates?.[id] === undefined && progressFallback.has(id)));
    activeBreakers.forEach((id) => setProp(id, 'active'));
    powered = quests.isStepDone(questId, 'mains');
    if (powered) {
      setProp('mains', 'active');
      world.setPowered(true);
    }
    for (const prop of level.props) {
      if (prop.kind !== 'locker' && prop.kind !== 'archive') continue;
      if (snap.propStates?.[prop.id] === 'open' || archives.has(prop.id)) {
        setProp(prop.id, 'open');
        continue;
      }
      const pending = snap.remainingLoot?.[prop.id];
      if (Array.isArray(pending)) {
        const loot = pending.filter((entry) => entry && Object.hasOwn(ITEMS, entry.id) &&
          Number.isSafeInteger(entry.count) && entry.count > 0);
        if (loot.length) remainingLoot.set(prop.id, loot);
      }
    }
    refreshQuestUi();
    refreshQuestMini();
    refreshHotbar();
    refreshTorch();
  }

  /** 把当前状态写回存档 */
  let savedThrough = performance.now();
  function writeCurrentSave(): boolean {
    if (!currentSaveId) return false;
    const now = performance.now();
    const delta = Math.floor((now - savedThrough) / 1000);
    const prev = getSave(currentSaveId);
    const saved = updateSave(currentSaveId, {
      playTime: (prev?.playTime ?? 0) + delta,
      snapshot: {
        seed,
        levelId: map.id,
        sanity,
        player: hidingCheckpoint(),
        inventory: { slots: inventory.slots.map((s) => (s ? { ...s } : null)), selected: inventory.selected },
        torch: { ...torch },
        quest: {
          id: questId,
          steps: (quests.get(questId)?.steps ?? []).map((st) => ({
            id: st.def.id, progress: st.progress, done: st.done,
          })),
        },
        archives: [...archives],
        propStates: Object.fromEntries(propState),
        remainingLoot: Object.fromEntries(remainingLoot),
      },
    });
    if (saved) savedThrough += delta * 1000;
    return saved;
  }

  // 每 25 秒自动存一次；退出时再存一次
  const autoSaveTimer = window.setInterval(() => {
    if (!running || dying > 0 || !writeCurrentSave()) return;
    // 右上角短暂提示保存成功
    const tip = document.getElementById('saveTip');
    if (tip) {
      tip.classList.add('show');
      later(() => tip.classList.remove('show'), 1200);
    }
  }, 25000);
  sig.addEventListener('abort', () => window.clearInterval(autoSaveTimer));

  function finishLevel(): void {
    const seconds = Math.floor((performance.now() - startedAt) / 1000);
    stop();
    showMenuScreen('你离开了这一层', '再玩一次', `用时 ${seconds} 秒 · ${map.code} 已通关`);
    const again = menu.querySelector<HTMLButtonElement>('[data-action="start"]')!;
    again.onclick = () => location.reload();
    startMenuScene();
    ensureMusic().setActive(true);
    ensureMusic().play();
  }
  const input = createInput(canvas, {
    sensitivity: settings.sensitivity / 100,
    enabled: () => currentScreen === 'none' && dying === 0,
  });
  resetGameInput = input.reset;
  updateGameSensitivity = input.setSensitivity;
  const amb = ensureAmbient();

  const audio = createAudio({ volume: settings.volume });
  updateGameVolume = audio.setVolume;
  pauseGameAudio = (paused) => {
    audio.setPaused(paused);
    if (paused || currentScreen !== 'none') amb.stopWind();
    else amb.startWind(map.style);
  };
  void audio.start().catch((error: unknown) => {
    console.warn('音频启动失败，本次静音运行。', error);
  });

  // 进场显示选中关卡，随后淡出。
  const levelCard = document.getElementById('levelCard');
  if (levelCard) {
    levelCard.querySelector('.level-num')!.textContent = map.code.replace('LEVEL ', '');
    levelCard.querySelector('.level-name')!.textContent = map.name;
    levelCard.classList.remove('hidden');
    later(() => levelCard.classList.add('show'), 0);
    later(() => {
      levelCard.classList.remove('show');
      later(() => levelCard.classList.add('hidden'), 900);
    }, 1500);
  }

  applyDebugUi();
  refreshStamina();
  updatePerformanceLabel();

  const crouchButton = document.getElementById('btnCrouch');
  const torchButton = document.getElementById('btnTorch');
  let crouching = false;
  let activeHideSpot: HideSpot | null = null;
  let hideBlend = 0;
  let hideTransition: { spot: HideSpot; entering: boolean; elapsed: number; fromX: number; fromZ: number; fromYaw: number } | null = null;
  let crouchKeyWasDown = false;
  const hideCooldowns = new Map<string, number>();

  function updateCrouchButton(): void {
    crouchButton?.classList.toggle('on', crouching || !!activeHideSpot || !!hideTransition);
    const label = hideTransition ? (hideTransition.entering ? '进入中' : '离开中') : activeHideSpot ? '离开' : '蹲下';
    const span = crouchButton?.querySelector('span');
    if (span) span.textContent = label;
    crouchButton?.setAttribute('aria-label', label);
    crouchButton?.setAttribute('aria-pressed', String(crouching || !!activeHideSpot || !!hideTransition));
  }

  function toggleCrouchOrHide(): void {
    if (hideTransition) return;
    if (activeHideSpot) {
      hideTransition = { spot: activeHideSpot, entering: false, elapsed: 0, fromX: player.x, fromZ: player.z, fromYaw: yaw };
      crouching = false;
      audio.cue('door');
      updateCrouchButton();
      return;
    }
    const spot = level.hideSpots.find((candidate) => canEnterHideSpot(player, yaw, candidate));
    if (spot) {
      if ((hideCooldowns.get(spot.id) ?? 0) > 0) {
        notify('这个洞口还未冷却', 'warn');
        return;
      }
      hideTransition = { spot, entering: true, elapsed: 0, fromX: player.x, fromZ: player.z, fromYaw: yaw };
      crouching = true;
      audio.cue('locker');
      updateCrouchButton();
      return;
    }
    crouching = !crouching;
    updateCrouchButton();
  }

  function hidingCheckpoint() {
    const spot = activeHideSpot ?? hideTransition?.spot;
    return spot ? { x: spot.entryX, z: spot.entryZ, yaw: hideViewYaw(spot), pitch: 0 }
      : { x: player.x, z: player.z, yaw, pitch };
  }

  function advanceHideTransition(dt: number): void {
    for (const [id, remaining] of hideCooldowns) {
      const next = Math.max(0, remaining - dt);
      if (next === 0) hideCooldowns.delete(id);
      else hideCooldowns.set(id, next);
    }
    if (!hideTransition) return;
    const transition = hideTransition;
    transition.elapsed = Math.min(0.5, transition.elapsed + dt);
    const progress = transition.elapsed / 0.5;
    const eased = progress * progress * (3 - 2 * progress);
    const pose = hideTransitionPose(transition.spot, progress, transition.entering, { x: transition.fromX, z: transition.fromZ });
    player.x = pose.x;
    player.z = pose.z;
    player.vx = player.vz = player.actualSpeed = 0;
    hideBlend = pose.blend;
    // 凹室内部的相机位于墙体内侧，必须始终朝洞口看；否则会直视背板而全黑。
    const viewYaw = hideViewYaw(transition.spot);
    const delta = Math.atan2(Math.sin(viewYaw - transition.fromYaw), Math.cos(viewYaw - transition.fromYaw));
    yaw = transition.fromYaw + delta * eased;
    if (progress >= 1) {
      if (transition.entering) {
        activeHideSpot = transition.spot;
        hideBlend = 1;
      } else {
        hideCooldowns.set(transition.spot.id, 20);
        activeHideSpot = null;
        hideBlend = 0;
      }
      hideTransition = null;
      updateCrouchButton();
    }
  }

  crouchButton?.classList.remove('on');
  function setTorchOn(on: boolean): void {
    if (torch.on !== on) world.toggleTorch?.();
    torch.on = on;
    torchButton?.classList.toggle('on', on);
    torchButton?.setAttribute('aria-pressed', String(on));
  }
  // The renderer begins with its light enabled.
  if (!torch.on) world.toggleTorch?.();
  setTorchOn(torch.on);

  crouchButton?.addEventListener('click', toggleCrouchOrHide, { signal: sig });
  torchButton?.addEventListener('click', () => {
    if (torch.charge > 0) {
      setTorchOn(!torch.on);
      audio.cue('switch');
    }
  }, { signal: sig });

  exitCurrent = () => {
    if (currentSaveId && !writeCurrentSave()) {
      notify('存档失败，已保留当前对局', 'warn');
      return false;
    }
    stop(false);
    return true;
  };

  const startedAt = performance.now();
  let last = startedAt;
  let raf = 0;
  const facing = spawnYaw(activeGrid);
  const savedYaw = restoredPosition ? slot?.snapshot.player.yaw ?? facing : facing;
  const savedPitch = restoredPosition ? slot?.snapshot.player.pitch ?? 0 : 0;
  let yaw = Number.isFinite(savedYaw) ? savedYaw : facing;
  let pitch = Number.isFinite(savedPitch) ? Math.max(-1.2, Math.min(1.2, savedPitch)) : 0;
  let dying = 0; // 0 = 活着；>0 = 死亡镜头进度（秒）
  let hudElapsed = 0;
  let hudFrames = 0;

  function resize(): void {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w > 0 && h > 0) {
      world.resize(w, h);
      updatePerformanceLabel();
    }
  }

  function visibilityChanged(): void {
    if (document.hidden) {
      sanityOverlay.hide();
      input.reset();
      pauseGameAudio?.(true);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    } else if (raf === 0) {
      pauseGameAudio?.(currentScreen !== 'none' && currentScreen !== 'cutscene');
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  }

  function stop(save = true): void {
    if (sig.aborted) return;
    if (save) writeCurrentSave();
    // 1) 先断开这一局的所有 DOM 监听，避免下次进入时重复注册
    session.abort();
    // 2) 停掉动画帧与输入
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    input.dispose();
    // 3) 停掉 AudioContext 与采样（风声、脚步、低吼）
    audio.dispose();
    ambient?.stopWind();
    ambient?.setDucked(false);
    // 4) 释放渲染资源，画布交回菜单场景
    if (bakedLibrary) disposeBakedLibrary(bakedLibrary);
    world.dispose();
    // 5) 清空交互与任务状态，下次进入重新建
    registry.clear();
    resetGameInput = null;
    updateGameSensitivity = null;
    updateGameVolume = null;
    applyGameQuality = null;
    applyGameShadows = null;
    applyGameSharpness = null;
    activeQuality = null;
    exitCurrent = null;
    pauseGameAudio = null;
    running = false;
    hudSession.grid = null;
    hudSession.selectSlot = () => {};
    hudSession.useSupply = () => null;
    hudSession.canUseWater = () => false;
    sanityOverlay.hide();
    canvas.dataset.encounter = 'idle';
    hudSession.getTorchCharge = () => 0;
    document.getElementById('levelCard')?.classList.add('hidden');
    document.getElementById('levelCard')?.classList.remove('show');
    document.getElementById('saveTip')?.classList.remove('show');
  }

  const deathTape = createDeathTape(canvas);

  function showDeathTape(duration: number): void {
    const tape = document.querySelector<HTMLCanvasElement>('#deathTapeFrame')!;
    const mode = document.getElementById('deathMode')!;
    const seconds = Math.max(0, Math.floor(duration / 1000));
    document.getElementById('deathCounter')!.textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((value) => String(value).padStart(2, '0')).join(':');
    deathSaveId = currentSaveId;
    stop(false);
    showScreen('deathTape');
    stopDeathPlayback = deathTape.play(tape, mode);
    document.querySelector<HTMLButtonElement>('[data-action="tape-retry"]')?.focus({ preventScroll: true });
  }

  function contextLost(): void {
    stop();
    showError('图形连接中断', new Error('WebGL 2 已断开，请重新加载以恢复画面。'));
  }

  let nextRender = 0;

  function loop(now: number): void {
    raf = 0;

    // 帧率上限：不到间隔就跳过这一帧（仍保留 RAF 回调节奏）
    const minInterval = 1000 / Math.max(30, settings.fpsCap || 120);
    if (now < nextRender - 0.8) {
      raf = requestAnimationFrame(loop);
      return;
    }
    nextRender = now - nextRender > minInterval ? now + minInterval : nextRender + minInterval;

    const frameTime = (now - last) / 1000;
    last = now;

    if (currentScreen !== 'none' && currentScreen !== 'cutscene') {
      raf = requestAnimationFrame(loop);
      return;
    }

    try {
      if (frameTime > 0) {
        const dt = Math.min(frameTime, 0.1);
        if (dying > 0) {
          dying += dt;
          world.render(player, yaw, pitch, entity, dt, dying);
          deathTape.capture(dying, dying >= GRAB_DURATION);
          if (dying >= GRAB_DURATION) {
            showDeathTape(now - startedAt);
            return;
          }
          raf = requestAnimationFrame(loop);
          return;
        }
        const look = input.takeLook();
        yaw += look.yaw;
        pitch = Math.max(-1.2, Math.min(1.2, pitch + look.pitch));
        if (input.state.crouch && !crouchKeyWasDown) toggleCrouchOrHide();
        crouchKeyWasDown = !!input.state.crouch;
        advanceHideTransition(dt);
        const hiding = !!activeHideSpot || !!hideTransition;
        const result = hiding ? { hitX: false, hitZ: false, speed: 0 } : stepPlayer(activeGrid, player, {
          forward: input.state.forward,
          strafe: input.state.strafe,
          yaw,
          sprint: input.state.sprint,
          crouch: crouching,
        }, dt);

        // 蹲着几乎没声，跑动最响
        const loudness = hiding ? 0 : player.crouching
          ? (result.speed < 0.2 ? 0 : 0.12)
          : (result.speed < 0.3 ? 0 : Math.min(1, result.speed / DEFAULT_PLAYER_CONFIG.runSpeed));
        const lights = world.getAudioLights(player.x, player.z);
        const lit = powered || (torch.on && torch.charge > 0) ||
          lights.some((light) => light.distance < 4 && light.walls === 0 && light.output > 0.72);
        sanity = stepSanity(sanity, Math.min(frameTime, 0.5), lit, entity?.mode === 'chase' && !hiding);
        refreshSanity();
        const sanityLost = sanity === 0;
        if (sanityLost !== wasLost) amb.setDucked(sanityLost);
        if (sanityLost && !wasLost && entity) {
          entity.mode = 'patrol';
          entity.alert = entity.memory = entity.repel = 0;
          entity.lastKnown = null;
          entity.path = [];
          entity.pathIndex = 0;
          entity.spawnProtection = Math.max(4, entity.spawnProtection);
        }
        wasLost = sanityLost;
        if (!sanityLost && !entity) {
          const spot = activeHideSpot ?? hideTransition?.spot;
          entity = encounter.advance(frameTime, spot ? { x: spot.entryX, z: spot.entryZ } : player);
          if (entity) canvas.dataset.encounter = 'active';
        }
        const concealed = hiding && !isWalkable(activeGrid, Math.floor(player.x / CELL_SIZE_METERS), Math.floor(player.z / CELL_SIZE_METERS));
        const visibleEntity = sanityLost ? undefined : entity;
        const info = visibleEntity ? stepEntity(activeGrid, visibleEntity, player, loudness, dt, undefined, interactionSounds, concealed) : undefined;
        interactionSounds.length = 0;
        const dist = visibleEntity ? Math.hypot(visibleEntity.x - player.x, visibleEntity.z - player.z) : Infinity;
        const stress = Math.max(0, Math.min(1, 1 - dist / 22));
        if (soundDirection) {
          if (settings.soundDirection && visibleEntity && dist <= 25 && dist > 0.1) {
            const angle = Math.atan2(visibleEntity.z - player.z, visibleEntity.x - player.x) - yaw;
            const nx = Math.sin(angle);
            const ny = -Math.cos(angle);
            soundDirection.style.display = 'block';
            soundDirection.style.left = `${50 + nx * 43}%`;
            soundDirection.style.top = `${50 + ny * 39}%`;
            soundDirection.style.transform = `translate(-50%, -50%) rotate(${Math.atan2(nx, -ny) * 180 / Math.PI}deg)`;
            soundDirection.style.opacity = String(0.12 + (1 - dist / 25) * 0.24);
          } else soundDirection.style.display = 'none';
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
            if (interactLabel) interactLabel.textContent = label;
            interactBtn.setAttribute('aria-label', label);
            interactBtn.classList.toggle('on', currentTarget !== null);
          }
        }

        // 手电耗电（每帧只改数值，UI 按 4% 步进刷新，避免每帧重排）
        if (torch.on) {
          torch.charge = Math.max(0, torch.charge - dt * 0.006);
          if (torch.charge <= 0) {
            setTorchOn(false);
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

        world.setNightmare(nightmare.advance(frameTime, player, yaw,
          !sanityLost && !hiding && !exitTimer && visibleEntity?.mode !== 'chase' && !info?.grabbed,
          isNightmareLit));
        world.render(player, yaw, pitch, visibleEntity, dt, 0, hideBlend);
        sanityOverlay.render(sanity, dt);
        audio.update(dt, {
          speed: result.speed,
          stress,
          mode: visibleEntity?.mode ?? 'dormant',
          sanityLost,
          powered,
          movement: player.mode,
          exhausted: player.exhausted,
          hidden: hiding,
          listener: { x: player.x, y: 1.62 + hideBlend * (NICHE_EYE_HEIGHT - 1.62), z: player.z, yaw, pitch },
          lights,
          threat: visibleEntity ? {
            distance: dist,
            x: visibleEntity.x, y: 1.22, z: visibleEntity.z,
            behind: Math.cos(Math.atan2(visibleEntity.z - player.z, visibleEntity.x - player.x) - yaw) < 0,
            pan: Math.sin(Math.atan2(visibleEntity.z - player.z, visibleEntity.x - player.x) - yaw),
            walls: dist <= 40 ? countWalls(activeGrid, player.x, player.z, visibleEntity.x, visibleEntity.z) : 2,
          } : undefined,
        });

        // 被抓后冻结游戏模拟，转入伸手和录像结算。
        if (info?.grabbed && encounter.spawn && !exitTimer) {
          recentDefeats.set(encounterKey, { spawnedAt: encounter.spawn, caughtAt: { x: player.x, z: player.z } });
          dying = 0.0001;
          showScreen('cutscene');
          audio.impact(entity?.kind);
        }

        hudElapsed += frameTime;
        hudFrames += 1;
        if (hudElapsed >= 0.4) {
          fpsSample = hudFrames / hudElapsed;
          frameTimeMs = 1000 / Math.max(1, fpsSample);
          hudFps.textContent = `${fpsSample.toFixed(0)} fps`;
          const protection = Math.ceil(encounter.protectionLeft);
          entityDebugText = sanityLost ? '理智耗尽 · 屏幕幻觉' : entity ? `mode=${entity.mode} dist=${dist.toFixed(1)}m alert=${entity.alert.toFixed(2)}`
            : protection > 0 ? `出生保护 · ${protection}s` : '寻找可达刷新点';
          if (debugMode) {
            hudState.textContent = visibleEntity ? `它 ${Math.round(dist)}m · ${labelOf(visibleEntity.mode)}` : entityDebugText;
            refreshDebugReadout();
          }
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
    if (currentScreen !== 'none' || document.hidden) return;
    amb.startWind(map.style);
    void audio.start().catch(() => {});
  };
  canvas.addEventListener('pointerdown', wakeAudio, { signal: sig });
  window.addEventListener('pointerdown', wakeAudio, { signal: sig });
  showScreen('none');
  resize();
  raf = requestAnimationFrame(loop);
}

// ---- 自定义按键布局 ----
const PRESET_KEY = 'backrooms.layout.presets.v1';
interface Preset { name: string; layout: LayoutMap }

function loadPresets(): Preset[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PRESET_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) =>
      typeof entry?.name === 'string' && entry.name !== '默认'
        ? [{ name: entry.name, layout: normalizeLayout(entry.layout) }]
        : []);
  } catch {
    return [];
  }
}

function storePresets(next: Preset[]): boolean {
  try {
    localStorage.setItem(PRESET_KEY, JSON.stringify(next));
    presets = next;
    return true;
  } catch {
    notify('无法写入布局预设', 'warn');
    return false;
  }
}

let presets = loadPresets();
let layout = loadLayout();
const defaultLayout = normalizeLayout();

function applyGameLayout(): void {
  applyLayout(layout, hud);
  if (inspectLayout(hud).length > 0) applyLayout(defaultLayout, hud);
}
let layoutDraft = normalizeLayout(layout);
let activePresetName = '';
const layoutStage = document.getElementById('layoutStage')!;
const layoutScale = document.querySelector<HTMLInputElement>('#layoutScale')!;
const layoutScaleValue = document.getElementById('layoutScaleValue')!;
let layoutTarget: HTMLElement | null = null;

function validateLayoutDraft(): LayoutMap | undefined {
  const draft = normalizeLayout(layoutDraft);
  hud.classList.add('is-measuring');
  try {
    applyLayout(draft, hud);
    const [issue] = inspectLayout(hud);
    if (!issue) return draft;
    notify(issue.kind === 'overlap' ? '实战区域的控件会重叠，请拉开间距' : '控件超出实战可用区域，请移入或缩小', 'warn');
  } finally {
    applyGameLayout();
    hud.classList.remove('is-measuring');
  }
}

function selectLayoutControl(el: HTMLElement | null): void {
  layoutTarget?.classList.remove('dragging');
  layoutTarget = el;
  el?.classList.add('dragging');
  layoutScale.disabled = !el;
  const scale = el ? layoutDraft[el.dataset.drag!]?.scale ?? 1 : 1;
  layoutScale.value = String(Math.round(scale * 100));
  layoutScaleValue.textContent = `${layoutScale.value}%`;
}

function openLayoutEditor(): void {
  if (!running) {
    notify('进入游戏后可编辑按键布局', 'warn');
    return;
  }
  layoutDraft = normalizeLayout(layout);
  activePresetName = '';
  layoutStage.replaceChildren();
  for (const key of DRAGGABLE) {
    const source = hud.querySelector<HTMLElement>(`[data-drag="${key}"]`);
    if (!source) continue;
    const clone = source.cloneNode(true) as HTMLElement;
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    clone.setAttribute('aria-hidden', 'true');
    clone.querySelectorAll('button').forEach((node) => { node.tabIndex = -1; });
    clone.tabIndex = -1;
    layoutStage.appendChild(clone);
  }
  showScreen('layoutEditor');
  renderLayoutDraft();
}

function closeLayoutEditor(): void {
  layoutStage.replaceChildren();
  selectLayoutControl(null);
  showScreen('settings');
}

function renderLayoutDraft(): void {
  applyLayout(layoutDraft, layoutStage);
  selectLayoutControl(null);
  const buttons = document.getElementById('layoutPresets')!;
  buttons.replaceChildren();
  for (const name of ['默认', ...presets.map((preset) => preset.name)]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.classList.toggle('active', activePresetName === name);
    button.addEventListener('click', () => {
      layoutDraft = normalizeLayout(presets.find((preset) => preset.name === name)?.layout);
      activePresetName = name;
      renderLayoutDraft();
    });
    buttons.appendChild(button);
  }
}

function bindLayoutEditorControls(): void {
  let drag: { key: string; id: number; offsetX: number; offsetY: number } | null = null;

  layoutStage.addEventListener('pointerdown', (event) => {
    const el = (event.target as Element).closest<HTMLElement>('[data-drag]');
    if (!el || drag || event.button !== 0) return;
    event.preventDefault();
    const rect = el.getBoundingClientRect();
    selectLayoutControl(el);
    drag = {
      key: el.dataset.drag!, id: event.pointerId,
      offsetX: event.clientX - (rect.left + rect.width / 2),
      offsetY: event.clientY - (rect.top + rect.height / 2),
    };
    el.setPointerCapture(event.pointerId);
  });

  layoutStage.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId || !layoutTarget) return;
    const bounds = layoutStage.getBoundingClientRect();
    const rect = layoutTarget.getBoundingClientRect();
    const width = layoutStage.clientWidth;
    const height = layoutStage.clientHeight;
    if (!width || !height) return;
    const x = (event.clientX - drag.offsetX - bounds.left - layoutStage.clientLeft) / width;
    const y = (event.clientY - drag.offsetY - bounds.top - layoutStage.clientTop) / height;
    const halfX = Math.min(rect.width / (2 * width), 0.5);
    const halfY = Math.min(rect.height / (2 * height), 0.5);
    const item = layoutDraft[drag.key]!;
    item.x = Math.max(halfX, Math.min(1 - halfX, x));
    item.y = Math.max(halfY, Math.min(1 - halfY, y));
    applyLayout(layoutDraft, layoutStage);
  });

  layoutStage.addEventListener('lostpointercapture', (event) => {
    if (drag?.id === event.pointerId) drag = null;
  });

  layoutScale.addEventListener('input', () => {
    const item = layoutTarget && layoutDraft[layoutTarget.dataset.drag!];
    if (!item) return;
    item.scale = Number(layoutScale.value) / 100;
    layoutScaleValue.textContent = `${layoutScale.value}%`;
    applyLayout(layoutDraft, layoutStage);
  });

  document.getElementById('btnLayoutClose')?.addEventListener('click', closeLayoutEditor);
  document.getElementById('btnLayoutSave')?.addEventListener('click', () => {
    const draft = validateLayoutDraft();
    if (!draft) return;
    if (!saveLayout(draft)) {
      notify('无法保存按键布局', 'warn');
      return;
    }
    layout = draft;
    closeLayoutEditor();
    notify('按键布局已保存', 'good');
  });
  document.getElementById('btnLayoutReset')?.addEventListener('click', () => {
    layoutDraft = normalizeLayout();
    activePresetName = '默认';
    renderLayoutDraft();
  });
  document.getElementById('btnPresetNew')?.addEventListener('click', () => {
    const draft = validateLayoutDraft();
    if (!draft) return;
    let number = 1;
    while (presets.some((preset) => preset.name === `预设 ${number}`)) number += 1;
    const name = `预设 ${number}`;
    if (!storePresets([...presets, { name, layout: draft }])) return;
    activePresetName = name;
    renderLayoutDraft();
  });
  document.getElementById('btnPresetDelete')?.addEventListener('click', () => {
    if (!presets.some((preset) => preset.name === activePresetName)) return;
    if (!storePresets(presets.filter((preset) => preset.name !== activePresetName))) return;
    activePresetName = '';
    renderLayoutDraft();
  });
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
  hud.dataset.mode = mode;
  setHudPopovers(null);
  if (currentScreen === 'none') applyGameLayout();
  for (const button of hud.querySelectorAll<HTMLButtonElement>('#hudModePanel [data-mode]')) {
    const selected = button.dataset.mode === mode;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  try {
    localStorage.setItem(HUD_MODE_KEY, mode);
  } catch {
    /* The mode still applies when storage is unavailable. */
  }
}

function setHudPopovers(open: 'tools' | 'modes' | null): void {
  document.getElementById('hudTools')?.classList.toggle('open', open === 'tools');
  document.getElementById('hudModePanel')?.classList.toggle('hidden', open !== 'modes');
  document.getElementById('btnHudTools')?.setAttribute('aria-expanded', String(open === 'tools'));
  document.getElementById('btnHudMode')?.setAttribute('aria-expanded', String(open === 'modes'));
}

type HudPanel = 'bag' | 'map' | 'archive';

function openHudPanel(kind: HudPanel): void {
  const title = document.getElementById('hudPanelTitle')!;
  const body = document.getElementById('hudPanelBody')!;
  const { inventory, player, props, grid, archives } = hudSession;
  if (!grid || !running) return;

  title.textContent = { bag: '背包', map: '附近地图', archive: '调查档案' }[kind];
  if (kind === 'bag') {
    const rows = inventory.slots.map((stack, index) => {
      const active = index === inventory.selected ? ' active' : '';
      const name = stack ? ITEMS[stack.id].name : '空';
      const count = stack ? `<span class="cnt">×${stack.count}</span>` : '';
      return `<button type="button" data-bag-slot="${index}" class="bag-row${active}" aria-pressed="${!!active}">
        <b>${index + 1}</b><span class="grow">${name}</span>${count}
      </button>`;
    }).join('');
    const selected = inventory.slots[inventory.selected]?.id;
    const itemAction = selected === 'almond_water'
      ? `<button type="button" class="ui-btn" data-use-water ${hudSession.canUseWater() ? '' : 'disabled'}>喝杏仁水</button>`
      : `<button type="button" class="ui-btn" data-use-battery ${selected === 'battery' && hudSession.getTorchCharge() < 1 ? '' : 'disabled'}>使用电池</button>`;
    body.innerHTML = rows + `<footer class="bag-footer"><span>手电电量 ${Math.round(hudSession.getTorchCharge() * 100)}%</span>${itemAction}</footer>`;
  } else if (kind === 'map') {
    const radius = 10;
    const cellX = Math.floor(player.x / CELL_SIZE_METERS);
    const cellY = Math.floor(player.z / CELL_SIZE_METERS);
    const propCells = new Map<string, string>();
    for (const prop of props) {
      propCells.set(`${Math.floor(prop.x / CELL_SIZE_METERS)},${Math.floor(prop.z / CELL_SIZE_METERS)}`, prop.kind);
    }

    const cells: string[] = [];
    for (let y = cellY - radius; y <= cellY + radius; y += 1) {
      for (let x = cellX - radius; x <= cellX + radius; x += 1) {
        const cls = [isWalkable(grid, x, y) ? 'walkable' : 'wall'];
        const kind = propCells.get(`${x},${y}`);
        if (kind) cls.push(kind === 'breaker' ? 'objective-breaker' : kind === 'mains' ? 'objective-mains' : kind === 'exit' ? 'objective-exit' : 'prop');
        if (x === cellX && y === cellY) cls.push('player');
        cells.push(`<i class="${cls.join(' ')}"></i>`);
      }
    }
    body.innerHTML = `<div class="map-grid" role="img" aria-label="玩家周围的 21 × 21 格地图" style="grid-template-columns:repeat(${radius * 2 + 1},1fr)">${cells.join('')}</div><div class="map-legend"><span><i class="objective-breaker"></i>配电箱</span><span><i class="objective-mains"></i>总闸</span><span><i class="objective-exit"></i>出口</span></div>`;
  } else {
    const recovered = props.filter((prop) => prop.kind === 'archive' && archives.has(prop.id));
    const notes: Record<string, string> = {
      'archive-1': '走廊里有两个配电箱。指示灯都亮起来以后，再去找总闸。',
      'archive-2': '它会循声靠近。听见脚步逼近时，停下奔跑，找掩护并蹲下。',
    };
    body.innerHTML = `<article class="archive-entry"><h3>实体 · Bacteria</h3>
      <p>Level 0 的游荡实体。它会追逐视野中的目标，也会调查附近的响动。</p></article>` +
      (recovered.length ? recovered.map((prop) => `<article class="archive-entry">
        <h3>${escapeHtml(prop.name)}</h3><p>${notes[prop.id] ?? '已回收。'}</p>
      </article>`).join('') : '<p class="ui-row__note">尚未收集到调查档案。</p>');
  }
  if (currentScreen !== 'hudPanel') {
    showScreen('hudPanel');
    document.getElementById('btnHudPanelClose')?.focus();
  }
}

const QUEST_FOLD_KEY = 'backrooms.hud.questFolded.v1';

function bindQuestDisclosure(): void {
  const panel = document.getElementById('questPanel')!;
  const toggle = document.getElementById('btnQuestToggle')!;
  const list = document.getElementById('questList')!;
  let folded = false;
  try { folded = localStorage.getItem(QUEST_FOLD_KEY) === 'true'; } catch { /* Session-only fallback. */ }

  function update(): void {
    panel.classList.toggle('folded', folded);
    toggle.setAttribute('aria-expanded', String(!folded));
    list.inert = folded;
  }

  toggle.addEventListener('click', () => {
    folded = !folded;
    update();
    try { localStorage.setItem(QUEST_FOLD_KEY, String(folded)); } catch { /* Keep the session value. */ }
  });
  update();
}

function bindHudControls(): void {
  const bar = document.getElementById('sideBar')!;
  bar.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || !running || currentScreen !== 'none') return;
    const expanded = button.getAttribute('aria-expanded') === 'true';
    if (button.id === 'btnHudMode') setHudPopovers(expanded ? null : 'modes');
    else if (button.id === 'btnHudTools') setHudPopovers(expanded ? null : 'tools');
    else if (button.id === 'btnSettings') showScreen('settings');
    else {
      const panel = button.dataset.panel;
      if (panel === 'bag' || panel === 'map' || panel === 'archive') openHudPanel(panel);
    }
  });

  document.getElementById('hudModePanel')?.addEventListener('click', (event) => {
    const mode = (event.target as Element).closest<HTMLButtonElement>('button[data-mode]')?.dataset.mode;
    if (mode === 'full' || mode === 'compact' || mode === 'immersive') applyHudMode(mode);
  });
  document.getElementById('hudPanelBody')?.addEventListener('click', (event) => {
    if (currentScreen !== 'hudPanel') return;
    const target = event.target as Element;
    if (target.closest('[data-use-battery], [data-use-water]')) {
      const supply = hudSession.useSupply();
      if (supply) {
        openHudPanel('bag');
        notify(supply === 'battery' ? '手电筒已充电' : '杏仁水恢复了体力与理智', 'good');
        document.querySelector<HTMLElement>('.bag-footer button:not(:disabled), [data-bag-slot].active')?.focus();
      }
      return;
    }
    const button = target.closest<HTMLButtonElement>('[data-bag-slot]');
    if (!button) return;
    const index = Number(button.dataset.bagSlot);
    hudSession.selectSlot(index);
    openHudPanel('bag');
    document.querySelector<HTMLElement>(`[data-bag-slot="${index}"]`)?.focus();
  });
  document.getElementById('hudPanel')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) closeOverlay();
  });
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (currentScreen === 'none') setHudPopovers(null);
    else closeOverlay();
  });
}

// ---- 轻量通知 ----
let noticeTimer = 0;
let noticeHideTimer = 0;

/** 统一的短提示：拾取、任务、保存结果都走它 */
function notify(text: string, tone: 'info' | 'warn' | 'good' = 'info'): void {
  const box = document.getElementById('notice');
  if (!box) return;
  box.textContent = text;
  box.dataset.tone = tone;
  box.classList.remove('hidden');
  requestAnimationFrame(() => box.classList.add('show'));
  window.clearTimeout(noticeTimer);
  window.clearTimeout(noticeHideTimer);
  noticeTimer = window.setTimeout(() => {
    box.classList.remove('show');
    noticeHideTimer = window.setTimeout(() => box.classList.add('hidden'), 200);
  }, 1800);
}

// ---- 探索档案中心 ----
let selectedSaveId: string | null = null;
let pendingLevelId = 'level-0';
let editingSaveId: string | null = null;

const ALL_SCREENS = [
  'menu', 'saves', 'saveForm', 'confirm', 'settings', 'credits', 'layoutEditor', 'hudPanel', 'loading', 'deathTape',
] as const;
type ScreenName = (typeof ALL_SCREENS)[number] | 'none' | 'cutscene';

let currentScreen: ScreenName = 'menu';

function showScreen(id: ScreenName): void {
  if (currentScreen === 'deathTape' && id !== 'deathTape') {
    stopDeathPlayback?.();
    stopDeathPlayback = undefined;
  }
  if (id !== 'none') {
    document.querySelector<HTMLCanvasElement>('#sanityOverlay')!.hidden = true;
    resetGameInput?.();
    setHudPopovers(null);
  }
  for (const screen of ALL_SCREENS) {
    document.getElementById(screen)?.classList.toggle('hidden', screen !== id);
  }
  hud.classList.toggle('hidden', id !== 'none' || !running);
  currentScreen = id;
  pauseGameAudio?.(document.hidden || (id !== 'none' && id !== 'cutscene'));
  if (id === 'none') applyGameLayout();
}

/** Return to the owner of the current overlay. */
function closeOverlay(): void {
  switch (currentScreen) {
    case 'settings':
      if (running) applyGameShadows?.(settings.shadows);
      if (running && applyGameQuality && settings.quality !== activeQuality) {
        const switchQuality = applyGameQuality;
        showScreen('loading');
        void switchQuality(settings.quality).finally(() => {
          if (currentScreen === 'loading' && running) showScreen('none');
        });
      } else {
        showScreen(running ? 'none' : 'menu');
      }
      break;
    case 'hudPanel':
      showScreen(running ? 'none' : 'menu');
      break;
    case 'layoutEditor':
      closeLayoutEditor();
      break;
    case 'confirm': {
      const destination = confirmOrigin;
      const trigger = confirmTrigger;
      confirmAction = null;
      confirmOrigin = 'saves';
      confirmTrigger = null;
      showScreen(destination);
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
      break;
    }
    case 'saveForm':
      showScreen('saves');
      break;
    case 'saves':
    case 'credits':
      showScreen('menu');
      break;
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
  renderLevelCards('levelCards', slot.snapshot.levelId, false);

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
      <small>${level.name}${level.status === 'open' ? ` · ${level.size.w}×${level.size.h}` : ''}</small>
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
  renderLevelCards('formLevels', level, !slot);

  const hint = document.getElementById('saveFormHint');
  if (hint) hint.textContent = '';

  const ok = document.getElementById('btnSaveFormOk');
  if (ok) ok.textContent = slot ? '保存档案' : '创建并进入';

  showScreen('saveForm');
}

let confirmAction: (() => void) | null = null;
let confirmOrigin: 'saves' | 'none' | 'settings' = 'saves';
let confirmTrigger: Element | null = null;

function askConfirm(
  text: string,
  action: () => void,
  origin: typeof confirmOrigin = 'saves',
): void {
  confirmAction = action;
  confirmOrigin = origin;
  confirmTrigger = document.activeElement;
  const label = document.getElementById('confirmText');
  const detail = document.getElementById('confirmDetail');
  const button = document.getElementById('btnConfirmOk');
  if (label) label.textContent = text;
  if (detail) detail.textContent = origin === 'saves' ? '删除后无法恢复。' : '会先自动保存进度。';
  if (button) button.textContent = origin === 'saves' ? '删除' : '保存并返回';
  showScreen('confirm');
  document.getElementById('btnConfirmCancel')?.focus({ preventScroll: true });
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
    music = createMusic('music/menu.ogg', settings.musicVolume);
  }
  return music;
}

function ensureSfx(): Sfx {
  if (!sfx) sfx = createSfx(settings.volume);
  return sfx;
}

function ensureAmbient(): Ambient {
  if (!ambient) ambient = createAmbient(settings.volume);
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
      if (!selectedSaveId || !deleteSave(selectedSaveId)) {
        notify('无法删除档案', 'warn');
        return;
      }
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
      if (!updateSave(editingSaveId, { name: name.trim(), note: note.trim() })) {
        if (hint) hint.textContent = '存档写入失败，请检查存储空间';
        return;
      }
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
        sanity: 1,
        player: { x: 0, z: 0, yaw: 0, pitch: 0 },
        inventory: { slots: [null, null, null, null, null], selected: 0 },
        torch: { on: true, charge: 1 },
        quest: { id: questIdFor(levelInfo), steps: [] },
        archives: [],
      },
    });

    if (!slot) {
      if (hint) hint.textContent = '存档写入失败，请检查存储空间';
      return;
    }

    selectedSaveId = slot.id;
    void begin(slot);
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
    if (currentScreen === 'confirm') closeOverlay();
    else confirmTrigger = null;
  });
}

function bindUiSounds(): void {
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (!target.closest('#btnInteract') && target.closest('button, [data-action], [data-quality]')) {
      ensureSfx().play('click');
    }
  }, true);
  document.addEventListener('pointerenter', (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('#menuItems button')) ensureSfx().play('hover');
  }, true);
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
    `渲染      ${activeQuality ?? settings.quality} · ${canvas.width}×${canvas.height}\n` +
    `贴图      ${bakeSizeUsed}px · ${textureMemoryMB.toFixed(0)}MiB（估算）\n` +
    `烘焙      ${lastBakeMs}ms\n` +
    `HUD 模式  ${hudMode}\n` +
    `实体      ${entityDebugText}\n` +
    `—— 最近错误 ——\n${formatErrors(5)}`;
}

function updatePerformanceLabel(): void {
  const perf = document.getElementById('hudPerf');
  if (perf) perf.textContent = `${canvas.width}×${canvas.height} · 贴图 ${bakeSizeUsed}px · ${textureMemoryMB.toFixed(0)}MiB`;
}

let fpsSample = 0;
let entityDebugText = '未生成';

let settingsNoticeTimer = 0;
function markSettingsChanged(): boolean {
  const saved = saveSettings();
  const state = document.getElementById('settingsSaveState');
  if (state) {
    state.textContent = saved ? '已保存' : '无法保存设置';
    state.classList.toggle('saved', saved);
    window.clearTimeout(settingsNoticeTimer);
    if (saved) settingsNoticeTimer = window.setTimeout(() => {
      state.textContent = '';
      state.classList.remove('saved');
    }, 1400);
  }
  return saved;
}

function persistSettings(): void {
  if (markSettingsChanged()) notify('设置已保存');
  else notify('当前设置已应用，但无法写入本机', 'warn');
  closeOverlay();
}

function syncSettingsUi(): void {
  document.querySelectorAll<HTMLButtonElement>('#shadowGroup [data-shadow]').forEach((button) => {
    const selected = button.dataset.shadow === settings.shadows;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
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
  const directionToggle = document.getElementById('soundDirectionToggle') as HTMLInputElement | null;
  document.querySelectorAll<HTMLButtonElement>('#sharpnessGroup [data-sharpness]').forEach((button) => {
    const selected = button.dataset.sharpness === settings.sharpness;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  if (directionToggle) directionToggle.checked = settings.soundDirection;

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
  const directionToggle = document.getElementById('soundDirectionToggle') as HTMLInputElement | null;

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
  document.getElementById('shadowGroup')?.addEventListener('click', (event) => {
    const value = (event.target as Element | null)?.closest<HTMLElement>('[data-shadow]')?.dataset.shadow;
    if (value !== 'auto' && value !== 'low' && value !== 'medium' && value !== 'high') return;
    settings.shadows = value;
    syncSettingsUi();
    markSettingsChanged();
  });
  document.getElementById('qualityGroup')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-quality]');
    if (!button?.dataset.quality) return;
    settings.quality = button.dataset.quality as QualityLevel;
    syncSettingsUi();
    markSettingsChanged();
  });

  document.getElementById('sharpnessGroup')?.addEventListener('click', (event) => {
    const value = (event.target as Element | null)?.closest<HTMLElement>('[data-sharpness]')?.dataset.sharpness;
    if (value !== 'sharp' && value !== 'standard' && value !== 'soft') return;
    settings.sharpness = value;
    applyGameSharpness?.(value);
    syncSettingsUi();
    markSettingsChanged();
  });
  directionToggle?.addEventListener('change', () => {
    settings.soundDirection = directionToggle.checked;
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
    updateGameSensitivity?.(settings.sensitivity / 100);
    syncSettingsUi();
    markSettingsChanged();
  });

  volumeInput?.addEventListener('input', () => {
    settings.volume = (Number(volumeInput.value) || 0) / 100;
    updateGameVolume?.(settings.volume);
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
    settings.shadows = 'auto';
    settings.sensitivity = 100;
    settings.volume = 0.85;
    settings.musicVolume = 1;
    settings.fpsCap = 120;
    settings.sharpness = 'soft';
    settings.soundDirection = false;
    applyGameSharpness?.(settings.sharpness);
    debugMode = false;
    updateGameSensitivity?.(settings.sensitivity / 100);
    updateGameVolume?.(settings.volume);
    sfx?.setVolume(settings.volume);
    ambient?.setVolume(settings.volume);
    music?.setVolume(settings.musicVolume);
    syncSettingsUi();
    applyDebugUi();
    persistSettings();
  });
}

function quitToMenu(): void {
  if (!exitCurrent?.()) return;
  showMenuScreen('THE BACKROOMS', '继续游戏', '选择探索档案继续。');
  startMenuScene();
  const player = ensureMusic();
  player.setActive(true);
  player.play();
}

// ---- 菜单交互 ----
function bindMenu(): void {
  document.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'tape-retry' || action === 'tape-menu') {
      if (currentScreen !== 'deathTape') return;
      if (action === 'tape-retry') {
        const slot = deathSaveId ? getSave(deathSaveId) : null;
        deathSaveId = null;
        void begin(slot);
      } else {
        deathSaveId = null;
        showMenuScreen('THE BACKROOMS', '继续游戏', '选择探索档案继续。');
        startMenuScene();
        const player = ensureMusic();
        player.setActive(true);
        player.play();
      }
      return;
    }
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
      showScreen('credits');
    } else if (action === 'settings') {
      showScreen('settings');
    } else if (action === 'quit') {
      const cap = (window as unknown as { Capacitor?: { Plugins?: { App?: { exitApp?: () => void } } } }).Capacitor;
      if (cap?.Plugins?.App?.exitApp) cap.Plugins.App.exitApp();
      else tip.textContent = '按手机返回键即可退出。';
    }
  });

  // 键盘：上下选择 + 回车
  window.addEventListener('keydown', (event) => {
    if (currentScreen !== 'menu') return;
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

  tip.textContent = '左侧摇杆移动，右侧拖动视角。点按奔跑键切换跑步和走路。';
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
  bindSaveScreens();
  bindLayoutEditorControls();
  bindHudControls();
  bindQuestDisclosure();
  new ResizeObserver(() => {
    if (currentScreen === 'none') applyGameLayout();
  }).observe(hud);
  applyHudMode(hudMode);
  const menuButton = document.getElementById('btnHudToMenu');
  const requestMenu = (): void => {
    if (running && currentScreen === 'none') askConfirm('返回主菜单？', quitToMenu, 'none');
  };
  menuButton?.addEventListener('click', requestMenu);
  menuButton?.addEventListener('touchend', (event) => {
    // Following a joystick gesture Chromium can deliver touchend without synthesizing click.
    const releasedInside = Array.from(event.changedTouches).some(({ clientX, clientY }) =>
      menuButton.contains(document.elementFromPoint(clientX, clientY)),
    );
    if (!releasedInside) return;
    event.preventDefault();
    requestMenu();
  }, { passive: false });
  document.getElementById('btnToMenu')?.addEventListener('click', () => {
    if (running && currentScreen === 'settings') askConfirm('返回主菜单？', quitToMenu, 'settings');
    else closeOverlay();
  });
  // 主菜单一出现就尝试播放；被浏览器拦会在第一次点击时自动补上
  ensureMusic().play();
} catch (error) {
  showError('地图生成失败', error);
}
