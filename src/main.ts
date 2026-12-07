import { createDarkGate, chaseDrain, steamHealth, escapeRemaining, tapeTime } from './logic/gameplayUpdate';
import { createAchievementToast } from './ui/achievementToast';
import { playStartup } from './ui/startup';
import { createLevelIntro, shouldPlayLevelIntro } from './ui/levelIntro';
import { GAME_CONFIG, DIFFICULTIES, type DifficultyId } from './config';
import {
  ACHIEVEMENTS, FIRST_STEP_METERS, loadUnlocked, saveUnlocked,
  type AchievementId,
} from './logic/achievements';
import { BATTERIES_REQUIRED, CAUSE_LABELS, DEATH_ADVICE, LIGHT_RECHARGE, LIGHT_SECONDS, SHUTTER_SECONDS, VALVE_SECONDS, finiteRange, steamExposureSeconds, steamPhase, canUseExit, type DeathCause } from './logic/operations';
import { createSessionScope } from './logic/session';
import { createRescueCooldowns, createRescueSession, WILL_STAMINA_FLOOR } from './logic/rescue';
import { loadingPresentation, type LoadingMode } from './logic/loading';
import { restoreSanity, stepSanity, SANITY_COUNTDOWN } from './logic/sanity';
import { createSanityOverlay } from './render/sanityOverlay';
import { createAudio } from './audio/rig';
import { createInput } from './input/touch';
import { entityConfig, stepEntity, repelAfterAttack, type EntityState } from './logic/entity';
import { createEncounter, type PreviousEncounter } from './logic/encounter';
import { createNightmare, NIGHTMARE_GAZE_SECONDS, nightmareEnabled } from './logic/nightmare';
import { CELL_SIZE_METERS, generate, findPath, isWalkable, isWalkableSegment, spawnYaw, type MazeGrid } from './logic/maze';
import { CHOCOLATE_SECONDS, createPlayer, DEFAULT_PLAYER_CONFIG, stepPlayer } from './logic/player';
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
  addItem, removeItem, createInventory, createTorch, cycleSlot, dropSelected, selectedItem, selectSlot,
  canDiscard, discardSelected, hotbarPageStart, HOTBAR_PAGE_SIZE,
  ITEMS, type InventoryState, type ItemStack, type TorchState,
} from './logic/inventory';
import { createLevel, reachableCells, requiredObjectives, validateLevel, type LevelDef, type PropDef } from './logic/level';
import { clearErrors, formatErrors, installGlobalErrorHook, logError } from './logic/log';
import { QuestLog, savedObjectiveIds } from './logic/quest';
import { LEVELS, getLevel, openLevels, questIdFor } from './logic/levels';
import {
  checkSaveHealth, createSave, deleteSave, formatDate, formatPlayTime,
  getSave, listSaves, savedMapSize, setActiveSave, updateSave, type SaveSlot,
} from './logic/save';
import { createWorld, EYE_HEIGHT, type WorldRender } from './render/world';
import { QUALITY_PRESETS, type ImageSharpness, type QualityLevel, type ShadowQuality } from './render/quality';
import { createHideEscape, canEnterHideSpot, hideTransitionPose, hideViewYaw, type HideSpot } from './logic/hiding';
import { GRAB_DURATION } from './render/grab';
import { createRenderDevice } from './render/device';
import { countWalls, type SoundEvent } from './logic/hearing';
import { addExploration, anomalyDestination, BehaviourLog, createResolutionController, createScareClock, createSmilerClock, createRadioClock, createPortalTransit, parseSeed, pocketAt, preferredPocket, RADIO_MESSAGES, randomSeed, seededRandom, type Position } from './logic/exploration';

const params = new URLSearchParams(location.search);

/** 解锁上帝模式用的指令码（开发者面板输入） */
const GOD_MODE_CODE = 'chr2012';
/** 开发者·上帝模式：由指令码解锁，开启后穿墙移动 */
let godMode = false;

/**
 * 一次「运行」的统计：从菜单开始游戏到通关或退出。
 * 放在模块级是为了跨层累积 —— 通关进入下一层时 begin() 会重新执行，
 * 如果统计写在 begin() 里，Level 0 捡的东西到结算页就全丢了。
 */
/** 已解锁的成就（跨局保留） */
const unlockedAchievements = loadUnlocked();
const rescueCooldowns = createRescueCooldowns((() => { try { return localStorage; } catch { return undefined; } })());
/** 由 begin() 注册：成就音效使用当前关卡的 WebAudio 上下文。 */
let achievementCue: (() => void) | undefined;
let heartCue: (() => void) | undefined;
const achievementBox = document.getElementById('achievementToast');
const achievementName = document.getElementById('achvName');
const achievementNote = document.getElementById('achvNote');
const achievementToast = achievementBox && achievementName && achievementNote
  ? createAchievementToast(achievementBox, achievementName, achievementNote,
      () => achievementCue?.(), error => logError('achievement-cue', error)) : undefined;
function syncAchievementVisibility(): void {
  achievementToast?.setAvailable(!document.hidden && !document.getElementById('startup') &&
    !document.body.classList.contains('dv-mode') && (currentScreen === 'none' || currentScreen === 'menu' || currentScreen === 'deathTape'));
}
function renderAchievementProgress(): void {
  const title = document.getElementById('achievementProgress');
  const list = document.getElementById('achievementList');
  if (title) title.textContent = `成就 ${unlockedAchievements.size}/${ACHIEVEMENTS.length}`;
  if (!list) return;
  list.replaceChildren(...ACHIEVEMENTS.map(def => {
    const row = document.createElement('div');
    row.className = 'achievement-list__row';
    const earned = unlockedAchievements.has(def.id);
    row.dataset.unlocked = String(earned);
    const name = document.createElement('strong');
    name.textContent = `${earned ? '已解锁' : '未解锁'} · ${def.name}`;
    const note = document.createElement('small');
    note.textContent = def.note;
    row.append(name, note);
    return row;
  }));
}
/** 跨档案首次解锁；事件发生时登记，通知按队列显示。 */
let achievementSavePending = false;
function unlock(id: AchievementId): void {
  if (unlockedAchievements.has(id)) return;
  unlockedAchievements.add(id);
  if ((achievementSavePending = !saveUnlocked(unlockedAchievements))) logError('achievement-save', new Error('成就记录无法写入本地存储'));
  achievementToast?.enqueue(id);
  if (currentScreen === 'settings') renderAchievementProgress();
}

const runStats = {
  /** 累计游玩毫秒（各层用时相加） */
  elapsedMs: 0,
  deathCount: 0,
  itemsFound: 0,
  propsOpened: 0,
};

function resetRunStats(): void {
  runStats.elapsedMs = 0;
  runStats.deathCount = 0;
  runStats.itemsFound = 0;
  runStats.propsOpened = 0;
}
/** 飞行升降输入：1 上升 / -1 下降 / 0 悬停（松开即停） */
let flyLift = 0;
/** 由 begin() 注册：上帝模式切换时用来刷新蹲下键的文案与状态 */
let refreshCrouchUi: (() => void) | undefined;
/** 由 begin() 注册：开上帝模式时若正躲在洞里，先退出来 */
let exitHidingForFlight: (() => void) | undefined;

interface Settings {
  quality: QualityLevel;
  shadows: ShadowQuality;
  sensitivity: number; // 30–200 percent
  volume: number; // 0 ~ 1
  musicVolume: number; // 0 ~ 1
  stepVolume?: number;
  entityVolume?: number;
  environmentVolume?: number;
  adaptiveResolution?: boolean;
  vibration?: boolean;
  sharpness: ImageSharpness;
  soundDirection: boolean;
  motionBlur: number;
  cameraShake?: boolean;
  /** 帧率上限，30 / 60 / 90 / 120 */
  fpsCap: number;
  /** 难度档位 */
  difficulty?: DifficultyId;
  /** 开发者·上帝模式是否已用指令码解锁（解锁后开关才可用） */
  godUnlocked?: boolean;
  /** 上帝模式当前是否开启 */
  godMode?: boolean;
}

const SETTINGS_KEY = 'backrooms.settings.v1';

const FPS_CAPS = [30, 60, 90, 120];

function boundedSetting(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function loadSettings(): Settings {
  const fallback: Settings = {
    quality: 'high', shadows: 'auto', sensitivity: 100, volume: 0.85, musicVolume: 1, fpsCap: 120,
    sharpness: 'soft', soundDirection: false, motionBlur: .35,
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
      stepVolume: boundedSetting(parsed.stepVolume, 1, 0, 1),
      entityVolume: boundedSetting(parsed.entityVolume, 1, 0, 1),
      environmentVolume: boundedSetting(parsed.environmentVolume, 1, 0, 1),
      adaptiveResolution: parsed.adaptiveResolution !== false,
      vibration: parsed.vibration !== false,
      sharpness: parsed.sharpness === 'sharp' || parsed.sharpness === 'standard' || parsed.sharpness === 'soft' ? parsed.sharpness : fallback.sharpness,
      soundDirection: typeof parsed.soundDirection === 'boolean' ? parsed.soundDirection : fallback.soundDirection,
      motionBlur: boundedSetting(parsed.motionBlur, .35, 0, 1),
      cameraShake: parsed.cameraShake !== false,
      fpsCap: FPS_CAPS.includes(parsed.fpsCap ?? 0) ? parsed.fpsCap! : fallback.fpsCap,
      difficulty: parsed.difficulty === 'calm' || parsed.difficulty === 'nightmare' ? parsed.difficulty : 'standard',
      godUnlocked: parsed.godUnlocked === true,
      godMode: parsed.godMode === true,
    };
  } catch {
    return fallback;
  }
}

const settings = loadSettings();

/** 上次会话已解锁并开着的，直接恢复 */
godMode = settings.godUnlocked === true && settings.godMode === true;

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
let starting = false;
const introLayer = document.getElementById('levelIntro');
const introVideo = document.querySelector<HTMLVideoElement>('#levelIntroVideo');
const introPoster = document.querySelector<HTMLImageElement>('#levelIntroPoster');
const introSkip = document.getElementById('levelIntroSkip');
const levelIntro = introLayer && introVideo && introPoster && introSkip
  ? createLevelIntro(introLayer, introVideo, introPoster, introSkip) : undefined;
let exitCurrent: (() => boolean) | null = null;
let pauseGameAudio: ((paused: boolean) => void) | null = null;
let menuScene: MenuScene | null = null;
let menuRaf = 0;
let music: MusicPlayer | null = null;
let levelMusic: MusicPlayer | null = null;

let sfx: Sfx | null = null;
let ambient: Ambient | null = null;
let resetGameInput: (() => void) | null = null;
let exitDV: (() => void) | null = null;
let updateGameSensitivity: ((sensitivity: number) => void) | null = null;
let updateGameVolume: ((volume: number) => void) | null = null;
let updateGameMix: (() => void) | null = null;
let entityLogText = () => "暂无实体状态变化";
let activeSeed: number | undefined;
function vibrate(pattern: number | number[]): void {
  if (settings.vibration === false || document.hidden) return;
  try { navigator.vibrate?.(pattern); } catch { /* unsupported WebView */ }
}
let applyGameQuality: ((quality: QualityLevel) => Promise<void>) | null = null;
let activeQuality: QualityLevel | null = null;
let applyGameShadows: ((value: ShadowQuality) => void) | null = null;
let applyGameSharpness: ((value: ImageSharpness) => void) | null = null;
let deathSaveId: string | null = null;

function showError(stage: string, error: unknown): void {

  // 出错时必须把加载页收掉，否则它盖在菜单上面，用户看不到错误信息
  document.getElementById('loading')?.classList.add('hidden');
  try {
    showMenuScreen(stage, '重新加载', '画面无法启动。下面这行是具体原因。');
    if (!running) startMenuScene();
  }
  catch (menuError) { logError('error-menu', menuError); }
  errorBox.textContent = error instanceof Error ? error.message : String(error);
  errorBox.classList.add('show');
}

function showMenuScreen(heading: string, buttonText: string, tipText: string): void {
  showScreen('menu');
  // begin() 一进来就把菜单音乐关了（setActive(false) + halt）。
  // 如果之后场景启动失败走 showError 回菜单，没有任何地方把音乐放回来，
  // 表现为「主菜单永久静音」。这里兜一下：只要不在局内，就确保菜单曲在放。
  // 音乐初始化失败不能影响调用方 —— showError 依赖这个函数把错误写出来。
  if (!running) {
    try {
      playMenuMusic();
    } catch (error) {
      console.warn('菜单音乐启动失败', error);
    }
  }
  // 只有通关结算会重新填这块；其它入口（启动、返回菜单）先清掉，避免残留上一局成绩
  document.getElementById('runSummary')?.classList.add('hidden');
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
    case 'search': return '在搜寻藏匿点';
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
  radioMessages?: readonly string[];
  getRadioRemaining?: () => number;
  mapInterference?: () => Position | undefined;
  selectSlot: (index: number) => void;
  visibleExit?: () => string | undefined;
  mapPropVisible?: (id: string) => boolean;
  discardSupply?: () => boolean;
  toggleTorch?: () => boolean;
  useSupply: () => 'battery' | 'almond_water' | 'chocolate' | null;
  canUseWater: () => boolean;
  getTorchCharge: () => number;
  /** 当前理智 0..1，背包右侧的大脑面板用 */
  getSanity: () => number;
} = {
  inventory: createInventory(),
  player: { x: 0, z: 0 },
  props: [],
  archives: new Set(),
  grid: null,
  selectSlot: () => {},
  useSupply: () => null,
  canUseWater: () => false,
  getSanity: () => 1,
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

/** Minimum presentation time; actual resource readiness is always required. */
async function warmUpScene(signal: AbortSignal, mode: LoadingMode, started: number): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>(resolve => {
    let timer = 0;
    const finish = () => { window.clearTimeout(timer); signal.removeEventListener('abort', finish); resolve(); };
    const tick = () => {
      if (signal.aborted) { finish(); return; }
      const state = loadingPresentation(mode, performance.now() - started, true);
      showLoading(state.done ? '场景准备完成' : mode === 'forced' ? '正在编辑着色器及画质 · 场景准备' : '正在恢复探索档案', state.progress);
      if (state.done) finish(); else timer = window.setTimeout(tick, 50);
    };
    signal.addEventListener('abort', finish, { once: true });
    tick();
  });
}

/** Each attempt owns its resources, even before the first render. */
async function begin(slot: SaveSlot | null = null, continuingRun = false, loadingMode: LoadingMode = 'normal', newArchive = false): Promise<void> {
  if (running || starting) return;
  starting = true;
  const scope = createSessionScope(error => logError('session-cleanup', error));
  const release = (): void => { if (scope.release()) resetSessionState(); };
  try {
    let arrival = Promise.resolve();
    if (levelIntro && shouldPlayLevelIntro(newArchive, slot?.snapshot.levelId, continuingRun)) {
      scope.cleanups.push(levelIntro.release);
      showScreen('loading');
      showLoading('正在准备场景', 0);
      stopMenuScene();
      music?.setActive(false); music?.rewind(); stopLevelMusic();
      // Called on the create button gesture, before expensive synchronous scene creation.
      arrival = levelIntro.play(scope.controller.signal, settings.volume);
      // Let the poster/video reach the compositor before heavy map generation.
      await new Promise<void>(resolve => window.setTimeout(resolve, 32));
      scope.controller.signal.throwIfAborted();
    } else levelIntro?.release();
    await beginSession(slot, continuingRun, scope.controller, scope.cleanups, release, loadingMode, arrival);
    if (!running && !scope.controller.signal.aborted) release();
  }
  catch (error) {
    if (scope.controller.signal.aborted) return;
    release();
    logError('session-start', error);
    showError('场景启动失败', error);
  } finally { starting = false; }
}

function resetSessionState(): void {
  resetGameInput = updateGameSensitivity = updateGameVolume = updateGameMix = null;
  applyGameQuality = applyGameShadows = applyGameSharpness = null;
  activeQuality = null;
  exitCurrent = pauseGameAudio = null;
  running = false;
  currentSaveId = null;
  achievementCue = heartCue = refreshCrouchUi = exitHidingForFlight = undefined;
  flyLift = 0;
  activeSeed = undefined;
  entityLogText = () => '暂无实体状态变化';
  Object.assign(hudSession, { inventory: createInventory(), player: {x:0,z:0}, props: [], archives: new Set<string>(), grid: null,
    radioMessages: undefined, getRadioRemaining: undefined, mapInterference: undefined, selectSlot: () => {}, useSupply: () => null,
    canUseWater: () => false, discardSupply: undefined, toggleTorch: undefined, visibleExit: undefined, mapPropVisible: undefined, getSanity: () => 1, getTorchCharge: () => 0 });
  try { navigator.vibrate?.(0); } catch { /* unsupported */ }
  canvas.style.filter = '';
  document.body.classList.remove('gameplay-visible', 'dv-mode');
  hud.inert = false; exitDV = null;
  canvas.classList.remove('dv-active');
  document.getElementById('dvOverlay')!.hidden = true;
  document.getElementById('btnDVExit')!.hidden = true;
  document.getElementById('btnDV')!.setAttribute('aria-pressed', 'false');
  setHudPopovers(null);
  canvas.dataset.encounter = 'idle';
  if (soundDirection) soundDirection.style.display = 'none';
  document.getElementById('levelCard')?.classList.add('hidden');
  document.getElementById('levelCard')?.classList.remove('show');
  document.getElementById('saveTip')?.classList.remove('show');
  window.clearTimeout(noticeTimer); window.clearTimeout(noticeHideTimer);
  document.getElementById('notice')?.classList.remove('show');
  document.getElementById('notice')?.classList.add('hidden');
}

async function beginSession(slot: SaveSlot | null, continuingRun: boolean, session: AbortController,
  cleanups: Array<() => void>, release: () => void, loadingMode: LoadingMode, arrival: Promise<void>): Promise<void> {
  // 从菜单进来的才是一次新运行；通关推进下一层要保留已累计的成绩
  if (running) return;
  if (!continuingRun) resetRunStats();

  // 用存档里的种子重建地图，保证读档后是同一张图
  let seed = slot?.snapshot.seed ?? SEED;
  const selectedLevel = slot ? getLevel(slot.snapshot.levelId) : lobby;
  if (!selectedLevel || selectedLevel.status !== 'open') {
    throw new Error('这份档案的地图尚未开放。');
  }
  const map = selectedLevel;
  const questId = questIdFor(map);
  const size = map.style === 'lobby' ? savedMapSize(slot?.snapshot.mapSize) ?? { w: MAP_W, h: MAP_H } : map.size;
  const powerPrerequisite = map.id === 'level-0' ? 'breakers' : map.id === 'level-2' ? 'isolation' : undefined;
  const requiredObjectiveIds = requiredObjectives(map.id);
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
  if (debugMode || !validation.ok || missingObjectiveIds.length > 0) {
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
  }
  if (!validation.ok || missingObjectiveIds.length > 0) {
    throw new Error('关卡生成失败：' + [...validation.problems, ...missingObjectiveIds.map((id) => `缺少任务物件：${id}`)].join('；'));
  }


  if (slot && seed !== slot.snapshot.seed && (slot.snapshot.player.x !== 0 || slot.snapshot.player.z !== 0 || slot.snapshot.quest?.steps?.length)) {
    throw new Error('原地图种子未通过关卡校验，已保留原档案，未将旧任务状态写入新地图。');
  }
  const expanded = addExploration(grid, level, seed, preferredPocket(grid, slot?.snapshot.player, slot?.snapshot.explorationPocket));
  grid = expanded.grid; level = expanded.level;
  const pockets = expanded.pockets;
  const scareRandom = seededRandom(seed ^ 0x1138a);
  const scareClock = createScareClock(scareRandom);
  const earlyLevel = map.id === 'level-0' || map.id === 'level-1';
  const smilerRandom = seededRandom(seed ^ 0x72a18 ^ Math.floor(Math.random()*0xffffffff));
  const smilerClock = createSmilerClock(smilerRandom, slot?.snapshot.smilerClock);
  let smilerLeft = 0;
  const randomSmiler = document.getElementById('randomSmiler')!;
  const randomSmilerImage = document.getElementById('randomSmilerImage') as HTMLImageElement;
  const dvOverlay = document.getElementById('dvOverlay')!;
  const dvTime = document.getElementById('dvTime')!;
  const dvButton = document.getElementById('btnDV')!;
  const dvExit = document.getElementById('btnDVExit')!;
  let dvActive = false, tapeSecond = -1;
  function setDV(active: boolean) {
    if (active === dvActive) return;
    resetGameInput?.();
    setHudPopovers(null);
    dvActive = active;
    document.body.classList.toggle('dv-mode', active);
    hud.inert = active;
    dvOverlay.hidden = !active;
    dvExit.hidden = !active;
    dvButton.setAttribute('aria-pressed', String(active));
    canvas.classList.toggle('dv-active', active);
    tapeSecond = -1;
    if (active) { dvTime.textContent = tapeTime(worldAge); dvExit.focus({preventScroll:true}); }
    else dvExit.blur();
    syncAchievementVisibility();
  }
  exitDV = () => setDV(false);
  randomSmiler.hidden = true;
  cleanups.push(() => { setDV(false); exitDV = null; randomSmiler.hidden = true; canvas.classList.remove('sanity-dim'); canvas.style.removeProperty('--sanity-brightness'); });
  const resolution = createResolutionController();
  const behaviour = new BehaviourLog();
  entityLogText = () => behaviour.text();
  activeSeed = seed;
  const radioMessages: string[] = Array.isArray(slot?.snapshot.radioMessages) ? slot.snapshot.radioMessages.filter(message => RADIO_MESSAGES.some(known => known === message)).slice(-16) : [];
  const radioClock = createRadioClock(slot?.snapshot.radioRemaining);
  const visitedCells = new Set<string>(); let previousCell = ''; let backtracking = false;
  let hiddenPortal: string | undefined;
  let portalFade: Animation | undefined;
  const portalTransit = createPortalTransit();
  let scareLeft = 0; let scareType = ""; let interferenceLeft = 0; let stalePosition: Position | undefined;
  let resolutionScale = 1;
  running = true;
  currentSaveId = slot?.id ?? null;
  setActiveSave(currentSaveId);
  showScreen('loading');
  const loadingStarted = performance.now();
  const initialLoadingStage = (stage: string) => loadingMode === 'forced' ? `正在编辑着色器及画质 · ${stage}` : stage;
  showLoading(initialLoadingStage('正在准备场景'), 0);
  const activeGrid = grid.warehouseExit ? { ...grid, cells: grid.cells.slice() } : grid;
  const rollupCell = grid.warehouseExit?.gate;
  function setRollup(open: boolean): void {
    if (rollupCell) activeGrid.cells[rollupCell.y * activeGrid.w + rollupCell.x] = open ? 1 : 0;
  }
  setRollup(false);

  stopMenuScene();
  music?.setActive(false);
  music?.rewind();
  stopLevelMusic();
  errorBox.classList.remove('show');
  errorBox.textContent = '';

  const quests = new QuestLog(level.quests, error => logError('quest-ui', error));
  const inventory = createInventory();
  const archives = new Set(Array.isArray(slot?.snapshot.archives) ? slot.snapshot.archives : []);
  const archiveKey = (id: string) => `${map.id}:${id}`;
  const torch: TorchState = createTorch();
  const registry = new InteractRegistry();
  cleanups.push(() => registry.clear());

  hudSession.inventory = inventory;
  hudSession.archives = archives;
  hudSession.props = level.props;
  hudSession.grid = activeGrid;
  hudSession.radioMessages = radioMessages;
  hudSession.getRadioRemaining = () => radioClock.remaining;
  hudSession.mapInterference = () => interferenceLeft > 0 ? stalePosition : undefined;

  hudSession.getTorchCharge = () => torch.charge;

  const propState = new Map<string, 'idle' | 'active' | 'open'>();
  const remainingLoot = new Map<string, readonly ItemStack[]>();
  const operation = slot?.snapshot.operation;
  let cells = Math.floor(finiteRange(operation?.cells, 0, BATTERIES_REQUIRED));
  let shutter = map.id === 'level-1' ? finiteRange(operation?.shutter, 0, SHUTTER_SECONDS) : 0;
  // 本局难度在进入关卡时定格：设置在游戏中途改动只影响下一局，
  // 结算页要显示这一局真正生效的档位。
  const runDifficultyId = settings.difficulty ?? 'standard';
  const diff = DIFFICULTIES[runDifficultyId];
  // 上限用本局难度的时间窗，读档回来的旧值也要按新窗口收进来
  const escapeWindow = diff.escapeSeconds;
  let escape = map.id === 'level-2' && operation?.escape !== undefined
    ? finiteRange(operation.escape, escapeWindow, escapeWindow)
    : undefined;
  let zeroElapsed = finiteRange(operation?.zeroElapsed, 0, SANITY_COUNTDOWN);
  let health = finiteRange(operation?.health, 1, 1);
  let worldAge = 0;
  let steamAge = finiteRange(operation?.steamAge, 0, Number.MAX_SAFE_INTEGER / 1000);
  let exitKey = level.exitOptions.includes(operation?.exitKey ?? '') ? operation!.exitKey : undefined;
  const circuits = new Map(Object.entries(operation?.circuits ?? {}).map(([id, value]) => [id, finiteRange(value, 0, LIGHT_SECONDS, -LIGHT_RECHARGE)]));
  const valves = new Map(Object.entries(operation?.valves ?? {}).map(([id, value]) => [id, finiteRange(value, 0, VALVE_SECONDS)]));
  const alarms = new Map<string, number>();
  const usedAlarms = new Set<string>();
  let valveWork: { def: PropDef; remaining: number } | undefined;
  let powered = false;
  let dangerReason: DeathCause = 'bacteria';
  let lastHideExit: { x: number; z: number } | undefined;
  let lastHideUntil = 0;
  let cleared = false;
  const interactionSounds: SoundEvent[] = [];
  let interactElapsed = 0;
  let currentTarget: ReturnType<InteractRegistry['update']> = null;
  // 这次游戏会话的所有监听器都挂在它上面，退出时一次性清干净
  const sig = session.signal;
  dvButton.addEventListener('click', () => { if (currentScreen === 'none' && dying === 0 && !cleared && !portalTransit.active) setDV(true); }, { signal: sig });
  dvExit.addEventListener('click', () => setDV(false), { signal: sig });
  cleanups.push(() => { portalTransit.cancel(); portalFade?.cancel(); portalFade = undefined; });

  const player = createPlayer(grid);
  // 体力也不继承：每次进关都是满的
  player.stamina = 1;
  player.exhausted = false;
  player.chocolate = finiteRange(operation?.chocolate, 0, CHOCOLATE_SECONDS);
  hudSession.player = player;
  const encounterKey = `${slot?.id ?? 'quick'}:${map.id}:${seed}`;
  flyLift = 0;
  const level2 = map.id === 'level-2';
  const bacteriaDarkGate = createDarkGate(2);
  const tuning = { graceSeconds: level2 ? 0 : diff.graceSeconds, spawnProtectionSeconds: level2 && runDifficultyId === 'nightmare' ? 0 : diff.spawnProtectionSeconds };
  // 实体分配（按层）：
  //   Level 0 —— 只有细菌
  //   Level 1 —— 狗 + 细菌
  //   Level 2 —— 细菌 + 梦魇（梦魇是独立遭遇）
  // 简单档只有细菌，不刷狗；中等以上按层分配
  const calmRun = runDifficultyId === 'calm';
  const primaryKind = map.id === 'level-1' && !calmRun ? 'hound' : 'bacteria';
  const encounter = createEncounter(activeGrid, seed, recentDefeats.get(encounterKey), Math.random,
    primaryKind, tuning);
  const secondEncounter = map.id === 'level-1' && !calmRun
    ? createEncounter(activeGrid, seed ^ 0x4642, recentDefeats.get(encounterKey), Math.random, 'bacteria', tuning)
    : undefined;
  let secondEntity: EntityState | undefined;
  const nightmare = nightmareEnabled(map.id, runDifficultyId)
    ? createNightmare(activeGrid, 0, runDifficultyId === 'nightmare') : undefined;
  let nightmareStatus = '';
  const sanityCanvas = document.querySelector<HTMLCanvasElement>('#sanityOverlay')!;
  const sanityOverlay = createSanityOverlay(sanityCanvas);
  cleanups.push(() => sanityOverlay.hide());
  // 保留原玩法：正常读档后体力、理智从满值开始。
  let sanity = 1;
  // 背包右侧的大脑面板读这个
  hudSession.getSanity = () => sanity;
  // 成就音效要用关卡内的 WebAudio 上下文
  achievementCue = () => audio.cue('achievement');
  heartCue = () => audio.cue('heart');

  // ---- 心率系统 ----
  // 正常 120，被追时上升；一分钟内被追两次会加速上升。
  // 高心率触发生存意志；实际实体攻击才触发殊死一搏。
  let heartRate = 120;
  const heartRow = document.getElementById('heartRow');
  const heartBpm = document.getElementById('heartBpm');
  const heartIcon = heartRow?.querySelector<SVGElement>('.hud-heart__icon');
  if (heartBpm) heartBpm.textContent = '120';
  if (heartRow) heartRow.dataset.zone = 'normal';
  if (heartIcon) heartIcon.style.transform = '';
  /** 最近两次被追的时间戳（世界时间） */
  const chaseStamps: number[] = [];
  let chaseMemory = false;
  const rescue = createRescueSession(rescueCooldowns, runDifficultyId);
  const rescueText = document.getElementById('rescueText');
  let rescueTextLeft = 0;
  let attackedThisFrame = false;
  if (rescueText) { rescueText.hidden = true; rescueText.textContent = ''; }
  cleanups.push(() => { if (rescueText) { rescueText.hidden = true; rescueText.textContent = ''; } });
  function showRescueText(text: string): void {
    if (rescueText) { rescueText.textContent = text; rescueText.hidden = false; }
    rescueTextLeft = 5;
  }
  /** 被硬扛一下时的红色闪屏强度 0..1 */
  let hitFlash = 0;
  let heartPulseTimer = 0;

  function tickHeart(delta: number): void {
    rescue.advance(delta);
    if (rescueTextLeft > 0) {
      rescueTextLeft = Math.max(0, rescueTextLeft - delta);
      if (rescueTextLeft === 0 && rescueText) rescueText.hidden = true;
    }
    const chasingNow = !godMode && !pocketAt(pockets, player) && (entity?.mode === 'chase' || secondEntity?.mode === 'chase');
    // 记录每一次「开始被追」
    if (chasingNow && !chaseMemory) {
      chaseStamps.push(worldAge);
      while (chaseStamps.length > 2) chaseStamps.shift();
    }
    chaseMemory = chasingNow;

    // 一分钟内被追两次 → 加速
    const recent = chaseStamps.length >= 2 && worldAge - chaseStamps[0]! <= 60;
    const rise = chasingNow ? (recent ? 26 : 12) : -7;
    heartRate = Math.max(120, Math.min(200, heartRate + rise * delta));

    // 静息时也显示脉搏；超过 150 BPM 才播放与 HUD 同步的心跳声。
    const interval = 60 / heartRate;
    heartPulseTimer -= delta;
    if (heartPulseTimer <= 0) {
      heartPulseTimer += interval;
      if (heartPulseTimer <= 0) heartPulseTimer = interval;
      if (heartRate > 150) heartCue?.();
    }

    const bpm = String(Math.floor(heartRate));
    if (heartBpm && heartBpm.textContent !== bpm) heartBpm.textContent = bpm;
    const zone = rescue.protection > 0 ? 'danger' : 'normal';
    if (heartRow && heartRow.dataset.zone !== zone) heartRow.dataset.zone = zone;
    const phase = Math.max(0, Math.min(1, 1 - heartPulseTimer / interval));
    const pulse = Math.max(0, 1 - Math.abs(phase - 0.12) / 0.12);
    if (heartIcon) heartIcon.style.transform = `scale(${1 + 0.22 * pulse})`;
  }

  // ---- 成就信号 ----
  let achievementTravelled = 0;

  const survivalStatus = document.getElementById('survivalStatus')!;
  cleanups.push(() => { survivalStatus.hidden = true; });
  let entity: EntityState | undefined;
  canvas.dataset.encounter = 'protected';
  entityDebugText = `出生保护 · ${Math.ceil(diff.graceSeconds)}s`;
  document.getElementById('hudLevel')!.textContent = level.name;
  let initializedWorld: WorldRender | undefined;
  let exitDelay = 0;
  /** 威胁隔墙数缓存与计时（音频衰减用，0.15s 刷新） */
  let threatWalls = 2;
  let threatWallTimer = 0;
  let lastAudioThreat: EntityState | undefined;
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
  cleanups.push(() => { if (bakedLibrary) disposeBakedLibrary(bakedLibrary); });
  cleanups.push(() => { if (initializedWorld) initializedWorld.dispose(); else renderer?.dispose(); });

  let sessionReady = false;
  async function loadMaterials(device: WebGLRenderer, selected: QualityLevel): Promise<BakedLibrary> {
    const size = Math.min(QUALITY_PRESETS[selected].textureSize, device.capabilities.maxTextureSize);
    const startup = !sessionReady;
    showLoading(startup ? initialLoadingStage('准备材质…') : '准备材质…', 0);
    const started = performance.now();
    const result = await bakeLibrary({
      renderer: device,
      size,
      signal: sig,
      onProgress: (done, total, material) => {
        if (sig.aborted) return;
        const stage = `正在准备${MATERIAL_LABELS[material] ?? material}（${done}/${total}）`;
        showLoading(startup ? initialLoadingStage(stage) : stage, startup ? .75 * done / total : done / total);
      },
    });
    if (sig.aborted) { disposeBakedLibrary(result); sig.throwIfAborted(); }
    lastBakeMs = Math.round(performance.now() - started);
    bakeSizeUsed = size;
    textureMemoryMB = estimateTextureMemory(result);
    return result;
  }

  {
    glContext = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | undefined;

    if (!glContext) throw new Error('当前设备不支持 WebGL 2');

    renderer = createRenderDevice(canvas, glContext);
    const onLoadingContextLost = (event: Event): void => {
      event.preventDefault();
      release();
      showError('图形连接中断', new Error('WebGL 2 在加载期间断开，请重新进入。'));
    };
    canvas.addEventListener('webglcontextlost', onLoadingContextLost, { signal: sig });
    try {
      bakedLibrary = await loadMaterials(renderer, initialQuality);
      sig.throwIfAborted();
    } finally {
      canvas.removeEventListener('webglcontextlost', onLoadingContextLost);
    }
    showLoading(initialLoadingStage('正在构建场景…'), .8);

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
    initializedWorld.setMotionBlur(settings.motionBlur);
    initializedWorld.setCameraShake(settings.cameraShake !== false);
    const missingObjectiveViews = requiredObjectiveIds.filter((id) => !initializedWorld!.hasProp(id));
    if (missingObjectiveViews.length > 0) {
      throw new Error(`任务物件已生成但未能加入场景：${missingObjectiveViews.join('、')}`);
    }
    if (debugMode) console.info('[THE BACKROOMS] 任务物件场景挂载完成', {
      required: requiredObjectiveIds,
      attached: requiredObjectiveIds.every((id) => initializedWorld!.hasProp(id)),
    });
    initializedWorld.render(player, 0, 0, entity, 0);
    activeQuality = initialQuality;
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

  const findControl = (name: string, circuit?: string) => level.props.find(p => p.feature === name && (!circuit || p.circuit === circuit));
  const signal = (source: { x: number; z: number }, strength: number) =>
    interactionSounds.push({ x: source.x, z: source.z, kind: 'impact', intensity: strength });

  function startAlarm(def: PropDef): void {
    if (usedAlarms.has(def.id)) return;
    usedAlarms.add(def.id);
    alarms.set(def.id, worldAge + 8);
    world.setPropEffect(def.id, 1);
    nextAlarmSound = worldAge + 1.15;
    audio.cue('alarm', def);
    signal(def, 2.2);
    notify('汽车警报响了。离开车辆，找掩体。', 'warn');
  }

  function revealExit(play = true): void {
    if (exitKey) { world.setPropVisible(exitKey, true); return; }
    const control = level.props.find(p => p.id === 'mains')!;
    const anchor = map.id === 'level-1' ? control : player;
    const candidates = level.props.filter(p => level.exitOptions.includes(p.id) && Math.hypot(p.x - anchor.x, p.z - anchor.z) < 20);
    const chosen = candidates[Math.floor(Math.random() * candidates.length)] ?? level.props.find(p => p.id === level.exitId);
    if (!chosen) return;
    exitKey = chosen.id;
    world.setPropVisible(exitKey, true);
    if (play) {
      audio.cue('exit', chosen);
      notify('逃生门已出现。跟随绿色安全出口标志，或打开附近地图。', 'good');
    }
  }

  /** 已关闭的主回路隔离阀数量（主线任务进度） */
  function isolationClosed(): number {
    return quests.stepProgress(questId, 'isolation');
  }

  function featureLabel(def: PropDef): string | undefined {
    if (def.feature === 'portal' || def.feature === 'portal-red') return def.name;
    if (def.feature === 'camp') return '检查营地并休息';
    if (def.feature === 'light') {
      const charge = circuits.get(def.id) ?? 0;
      return charge > 0 ? '关闭区域照明' : charge < 0 ? '区域电路充电中' : '启动区域照明';
    }
    if (def.feature === 'isolation') {
      // 主线目标：必须和普通截止阀区分开，否则玩家会去关支线上的截止阀
      const done = propState.get(def.id) === 'active';
      const closed = isolationClosed();
      if (done) return `主回路隔离阀 ${def.id.slice(-1)} · 已关闭（${closed}/2）`;
      if (valveWork?.def.id === def.id) return '正在拧动主回路隔离阀';
      return selectedItem(inventory)?.id === 'wrench'
        ? `关闭主回路隔离阀（${closed}/2）· 任务目标`
        : `主线阀门 ${def.id.slice(-1)} · 需手持重型管钳`;
    }
    if (def.feature === 'valve') {
      const done = propState.get(def.id) === 'active' || (valves.get(def.id) ?? 0) > 0;
      if (done) return '截止阀已关闭';
      if (valveWork?.def.id === def.id) return '正在拧动截止阀';
      return selectedItem(inventory)?.id === 'wrench'
        ? '关闭截止阀（支线，不推进任务）'
        : '支线截止阀 · 需手持重型管钳';
    }
    if (def.feature === 'pipe') return selectedItem(inventory)?.id === 'wrench' ? '敲击管道引开实体' : '需手持重型管钳';
    if (def.feature === 'alarm-car') return '搜车 · 有防盗装置';
    if (def.feature === 'car') return '打开后备箱';
    if (def.feature === 'crate') return def.name;
    return undefined;
  }

  function operateFeature(def: PropDef): boolean | undefined {
    if (def.feature === 'light') {
      const charge = circuits.get(def.id) ?? 0;
      if (charge < 0) return false;
      circuits.set(def.id, charge > 0 ? -LIGHT_RECHARGE : LIGHT_SECONDS);
      setProp(def.id, charge > 0 ? 'idle' : 'active');
      audio.cue('switch', def);
      return true;
    }
    if (def.feature === 'valve' || def.feature === 'isolation' || def.feature === 'pipe') {
      if (selectedItem(inventory)?.id !== 'wrench') { audio.cue('blocked'); return false; }
      if (def.feature === 'pipe') {
        const linked = level.props.filter(p => p.feature === 'steam')
          .sort((a,b) => Math.hypot(a.x - def.x, a.z - def.z) - Math.hypot(b.x - def.x, b.z - def.z))[0] ?? def;
        audio.cue('pipe', def);
        signal(linked, 2.3);
        return true;
      }
      if (propState.get(def.id) === 'active' || valveWork || (valves.get(def.id) ?? 0) > 0) return false;
      valveWork = { def, remaining: 1.4 };
      // 阀门是手轮转动，不是敲管道，用专门的摩擦吱呀声
      audio.cue('valve', def);
      return true;
    }
    if (def.feature === 'alarm-car' && !usedAlarms.has(def.id) && Math.random() < (player.actualSpeed > 1 ? 0.68 : 0.22)) {
      startAlarm(def);
      // 警报和搜刮是独立事件，不能反复阻断获取任务电池。
    }
    return undefined;
  }

  for (const def of level.props) {
    if (def.feature === 'steam' || def.feature === 'anomaly' || def.feature === 'rollup') continue;
    if (def.kind === 'exit') world.setPropVisible(def.id, false);
    const item: Interactable = {
      id: def.id,
      x: def.x,
      z: def.z,
      radius: def.radius,
      cooldown: 0.5,
      label: () => {
        if (propState.get(def.id) === 'open' || def.id === hiddenPortal) return null;

        if (def.kind === 'breaker') {
          return propState.get(def.id) === 'active' ? null : '开启配电箱';
        }
        if (def.kind === 'mains') {
          if (propState.get(def.id) === 'active') return null;
          if (map.id === 'level-0' && !quests.isStepDone(questId, 'breakers')) return '先开启两座配电箱';
          if (map.id === 'level-2' && !quests.isStepDone(questId, 'isolation')) return '先关闭两处隔离阀';
          if (cells < BATTERIES_REQUIRED) return `装入任务电池（${cells}/${BATTERIES_REQUIRED}）`;
          return map.id === 'level-1' ? '启动卷帘门' : map.id === 'level-2' ? '启动应急供电' : '拉下总闸';
        }
        if (def.kind === 'exit') {
          return canUseExit(map.id, powered, shutter, exitKey, def.id) ? '推开逃生门' : null;
        }
        if (def.kind === 'locker') return featureLabel(def) ?? '打开储物柜';
        return def.name;
      },
      onInteract: () => {
        if (propState.get(def.id) === 'open' || def.id === hiddenPortal) return false;

        if (def.kind === 'breaker') {
          if (propState.get(def.id) === 'active') return false;
          setProp(def.id, 'active');
          quests.advance(questId, 'breakers');
          if (quests.isStepDone(questId, 'breakers')) quests.advance(questId, 'cells', cells);
          audio.cue('switch');
          interactionSounds.push({ x: def.x, z: def.z, kind: 'switch', intensity: 0.72 });
          return true;
        }

        if (def.kind === 'mains') {
          if (powerPrerequisite && !quests.isStepDone(questId, powerPrerequisite)) {
            audio.cue('blocked');
            notify(powerPrerequisite === 'breakers' ? '先开启两座配电箱，再回来启动总闸。' : '先关闭两处主回路隔离阀，再启动应急供电。', 'warn', 4200, true);
            return false;
          }
          if (cells < BATTERIES_REQUIRED) {
            if (!removeItem(inventory, 'power_cell')) { notify('需要任务电池。搜查附近的补给容器。', 'warn'); return false; }
            cells += 1;
            quests.advance(questId, 'cells');
            world.setPropCells('mains', cells);
            audio.cue('battery');
            refreshHotbar();
            return true;
          }
          if (propState.get(def.id) === 'active' || !quests.complete(questId, 'mains')) return false;
          setProp(def.id, 'active');
          powered = true;
          unlock('first-power');
          if (map.id === 'level-0') world.setPowered(true);
          if (map.id === 'level-1') {
            shutter = SHUTTER_SECONDS;
            audio.cue('shutter', def);
          } else {
            // Level 0 拉闸 / Level 2 启动应急供电：重物落下 + 电流回响
            audio.cue('power', def);
            if (map.id === 'level-2') escape = escapeWindow;
            revealExit();
          }
          // 供电恢复会惊动实体
          if (entity) {
            entity.mode = 'investigate';
            entity.alert = Math.max(entity.alert, 0.6);
          }
          if (map.id === 'level-1') audio.cue('power', def);
          interactionSounds.push({ x: def.x, z: def.z, kind: 'impact', intensity: 0.9 });
          return true;
        }

        if (def.kind === 'exit') {
          if (!canUseExit(map.id, powered, shutter, exitKey, def.id)) { audio.cue('blocked'); return false; }
          setProp(def.id, 'open');
          amb.door();
          audio.cue('door');
          interactionSounds.push({ x: def.x, z: def.z, kind: 'door', intensity: 0.85 });
          if (!cleared) {
            cleared = true;
            player.vx = player.vz = player.actualSpeed = 0; player.mode = 'idle';
            input.reset(); audio.stopFootsteps();
            quests.complete(questId, 'escape');
            exitDelay = 0.9;
          }
          return true;
        }

        if (def.feature === 'portal' || def.feature === 'portal-red') {
          const pocket = pockets.find(p => def.id === `explore-${p.id}-entry` || def.id === `explore-${p.id}-exit`);
          if (!pocket || godMode || activeHideSpot || hideTransition || dying > 0 || cleared || portalTransit.active) return false;
          const leaving = def.id.endsWith('-exit');
          if (!leaving && (escape !== undefined || shutter > 0 || nightmare?.active || entity?.mode === 'chase' || secondEntity?.mode === 'chase')) {
            notify('危险尚未解除，暂时无法穿过异常门', 'warn'); return false;
          }
          const destination = leaving ? pocket.entry : pocket.inside;
          const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          const finish = (): void => {
            player.x = destination.x; player.z = destination.z;
            player.vx = player.vz = player.actualSpeed = 0; player.mode = 'idle';
            input.reset(); currentTarget = null;
            world.setPropState(def.id, 'idle'); // Visual only: the portal stays reusable.
            scareLeft = 0; interferenceLeft = 0; smilerLeft=0; randomSmiler.hidden=true; world.setSmilerBlackout(); if (earlyLevel) world.setNightmare(); world.setScareLight(1); world.setScareShadow();
            if (hiddenPortal) { world.setPropVisible(hiddenPortal, true); hiddenPortal = undefined; }
            if (!reducedMotion) {
              portalFade?.cancel();
              try { portalFade = document.getElementById('portalVeil')?.animate?.([{opacity: 1},{opacity: 0}], {duration: 420, easing: 'ease-out'}); } catch { /* optional animation */ }
            }
            notify(leaving ? '已返回原层级' : pocket.id === 'shelter' ? '发现幸存者营地 · 注意检查安全性' : '发现隐藏子层级 · 失落隔间', 'info');
            document.getElementById('hudLevel')!.textContent = leaving ? level.name : pocket.id === 'shelter' ? '幸存者营地' : '隐藏子层级 · 失落隔间';
            writeCurrentSave();
          };
          player.vx = player.vz = player.actualSpeed = 0; player.mode = 'idle';
          input.reset(); audio.stopFootsteps(); currentTarget = null;
          amb.door();
          audio.cue('door', def);
          if (reducedMotion) finish();
          else {
            portalFade?.cancel();
            try { portalFade=document.getElementById('portalVeil')?.animate?.([{opacity:0},{opacity:1}], {duration:350,easing:'ease-in-out',fill:'forwards'}); } catch { /* optional */ }
            world.setPropState(def.id, 'open');
            portalTransit.start(finish);
          }
          return true;
        }
        if (def.feature === 'camp') {
          const pocket = pocketAt(pockets, player);
          if (!pocket || pocket.id !== 'shelter') return false;
          setProp(def.id, 'open');
          if (pocket.safe) { sanity = Math.min(1, sanity + .25); player.stamina = 1; player.exhausted = false; notify('短暂休息 · 理智恢复 25%，体力恢复', 'good'); }
          else { sanity = Math.max(.01, sanity - .08); audio.cue('radio-static'); notify('这里有被翻动的痕迹。营地并不可靠，理智下降 8%。', 'warn'); }
          writeCurrentSave(); return true;
        }
        const performed = operateFeature(def);
        if (performed !== undefined) return performed;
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
          if (added > 0) {
            gained.push(`${ITEMS[entry.id].name}${added > 1 ? ` ×${added}` : ''}`);
            if (entry.id === 'wrench') unlock('first-shaft');
            runStats.itemsFound += added;
          }
          if (added < entry.count) pending.push({ id: entry.id, count: entry.count - added });
        }

        if (pending.length) {
          if (gained.length) remainingLoot.set(def.id, pending);
          notify(gained.length ? `获得 ${gained.join('、')}。剩余物品留在原处` : '背包已满，物品仍在原处', 'warn');
        } else {
          remainingLoot.delete(def.id);
          setProp(def.id, 'open');
          runStats.propsOpened += 1;
          unlock('first-loot');
          notify(`获得 ${gained.join('、')}`, 'good');
        }

        if (gained.length) {
          unlock('first-loot');
          if (def.kind === 'archive') archives.add(archiveKey(def.id));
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
  const hideBtn = document.getElementById('btnHide');
  const reticle = document.getElementById('reticle');
  const interactLabel = document.getElementById('interactLabel');
  if (interactLabel) interactLabel.textContent = '交互';
  interactBtn?.classList.remove('on');
  interactBtn?.setAttribute('aria-label', '交互');
  reticle?.classList.remove('is-active');
  hideBtn?.classList.add('hidden');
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
    const page = hotbarPageStart(inventory);
    document.querySelectorAll<HTMLElement>('#hud .hud-slot').forEach((el, offset) => {
      const index = page + offset;
      el.dataset.slot = String(index);
      if (index < 0) return;
      const stack = inventory.slots[index];
      el.classList.toggle('active', index === inventory.selected);
      el.classList.toggle('empty', !stack);
      const label = el.querySelector('i');
      if (label) label.textContent = stack ? ITEMS[stack.id].short : '空';
      const count = el.querySelector('b');
      if (count) count.textContent = stack && stack.count > 1 ? `${index + 1} ×${stack.count}` : String(index + 1);
      el.setAttribute('aria-pressed', String(index === inventory.selected));
      el.setAttribute('aria-label', `${index + 1} ${stack ? ITEMS[stack.id].name : '空'}`);
    });
    const held = selectedItem(inventory);
    const use = document.getElementById('btnUseHeld');
    if (use) {
      use.classList.toggle('hidden', !held || !ITEMS[held.id].usable);
      use.textContent = held ? ({ battery: '使用电池', almond_water: '喝杏仁水', chocolate: '吃巧克力', flashlight: '手电开关' } as Partial<Record<ItemStack['id'], string>>)[held.id] ?? '使用物品' : '使用物品';
    }
  }

  let lastTorchStep = -1;
  let lastSanityPercent = -1;
  const sanityValueEl = document.getElementById('hudSanityValue');
  const torchValueEl = document.getElementById('hudTorchValue');
  function refreshSanity(): void {
    const percent = Math.round(sanity*100);
    if (percent !== lastSanityPercent) { if (sanityValueEl) sanityValueEl.textContent=`${percent}%`; lastSanityPercent=percent; }
  }
  let lastInteractLabel = '';

  let staminaFadeTimer = 0;
  let lastStaminaPercent = -1;
  const staminaBar = document.getElementById('staminaBar');
  const staminaRow = document.getElementById('staminaRow');
  function refreshStamina(dt = 0): void {
    const percent = Math.round(player.stamina * 100);
    if (staminaBar && percent !== lastStaminaPercent) {
      staminaBar.style.width = `${percent}%`;
      lastStaminaPercent = percent;
    }
    if (!staminaRow) return;
    // 平时不显示；冲刺中、或体力没满、或力竭时才淡入
    const busy = player.exhausted || player.stamina < 0.995 || player.actualSpeed > 3.6;
    if (busy) staminaFadeTimer = 1.6;
    else staminaFadeTimer = Math.max(0, staminaFadeTimer - dt);
    staminaRow.classList.toggle('is-shown', staminaFadeTimer > 0 || busy);
  }

  function refreshTorch(): void {
    if (torchValueEl) torchValueEl.textContent = `${Math.round(torch.charge*100)}%${torch.on ? '' : ' · 关'}`;
    if (!torchMeter) return;
    torchMeter.style.width = `${Math.round(torch.charge * 100)}%`;
    torchMeter.classList.toggle('low', torch.charge < 0.2);
  }

  interactBtn?.addEventListener('click', () => {
    if (currentScreen !== 'none' || dying > 0) return;
    if (activeHideSpot || hideTransition || cleared || portalTransit.active) return;
    registry.update(activeGrid, player.x, player.z, yaw, 0);
    const label = registry.trigger();
    currentTarget = registry.target;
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

  refreshQuestUi();
  refreshQuestMini();
  refreshHotbar();
  refreshTorch();

  // 物品栏左右切换
  hotbar?.querySelectorAll<HTMLButtonElement>('[data-hot]').forEach((button) => {
    button.addEventListener('click', () => {
      if (currentScreen !== 'none' || dying > 0 || cleared) return;
      cycleSlot(inventory, button.dataset.hot === 'next' ? HOTBAR_PAGE_SIZE : -HOTBAR_PAGE_SIZE);
      refreshHotbar();
    }, { capture: true, signal: sig });
  });

  hudSession.selectSlot = (index) => {
    selectSlot(inventory, index);
    refreshHotbar();
  };
  hudSession.canUseWater = () => sanity < 1;
  hudSession.visibleExit = () => exitKey && canUseExit(map.id, powered, shutter, exitKey, exitKey) ? exitKey : undefined;
  hudSession.mapPropVisible = id => id !== hiddenPortal && propState.get(id) !== 'open' && world.hasProp(id);
  hudSession.discardSupply = () => {
    if (dying > 0 || cleared || portalTransit.active) return false;
    const index = inventory.selected;
    const discarded = discardSelected(inventory);
    if (!discarded) return false;
    if (currentSaveId && !writeCurrentSave()) {
      inventory.slots[index] = discarded;
      notify('存档失败，物品未丢弃', 'warn');
      return false;
    }
    refreshHotbar();
    notify('已丢弃所选物品整格', 'info');
    return true;
  };
  hudSession.useSupply = () => {
    if (dying > 0 || cleared || hideTransition || portalTransit.active) return null;
    const stack = selectedItem(inventory);
    if (stack?.id === 'battery' && torch.charge < 1) {
      torch.charge = Math.min(1, torch.charge + 0.5);
      audio.cue('battery');
      refreshTorch();
    } else if (stack?.id === 'almond_water' && hudSession.canUseWater()) {
      sanity = restoreSanity(sanity);
      zeroElapsed = 0;
      refreshSanity();
    } else if (stack?.id === 'chocolate') {
      player.stamina = Math.min(1, player.stamina + 0.20);
      player.chocolate = CHOCOLATE_SECONDS;
      audio.cue('paper');
      refreshStamina();
    } else return null;
    stack.count -= ITEMS[stack.id].consume;
    if (stack.count === 0) dropSelected(inventory);
    refreshHotbar();
    writeCurrentSave();
    return stack.id;
  };
  document.getElementById('btnUseHeld')?.addEventListener('click', () => {
    if (currentScreen !== 'none' || dying > 0 || cleared || hideTransition || portalTransit.active) return;
    if (selectedItem(inventory)?.id === 'flashlight') {
      hudSession.toggleTorch?.();
      return;
    }
    const supply = hudSession.useSupply();
    if (supply) notify(supply === 'battery' ? '手电筒已充电' : supply === 'chocolate' ? '体力恢复，获得 12 秒冲刺增益' : '理智恢复 50 点', 'good');
    else notify('当前状态无需使用该物品', 'info');
  }, { signal: sig });
  hotbar?.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((button) => {
    button.addEventListener('click', () => { if (currentScreen === 'none' && dying === 0 && !cleared) hudSession.selectSlot(Number(button.dataset.slot)); }, { signal: sig });
  });

  // ---- 存档：读档恢复 + 定时自动保存 ----
  let restoredPosition = false;
  if (slot) {
    const snap = slot.snapshot;
    // 恢复背包与手电
    for (let i = 0; i < inventory.slots.length; i += 1) {
      const slotData = snap.inventory?.slots?.[i] ?? null;
      inventory.slots[i] = slotData && Object.hasOwn(ITEMS, slotData.id) &&
        Number.isSafeInteger(slotData.count) && slotData.count > 0 ? { ...slotData, count: Math.min(slotData.count, ITEMS[slotData.id].stack) } : null;
    }
    selectSlot(inventory, snap.inventory?.selected ?? 0);
    if (snap.torch && Number.isFinite(snap.torch.charge)) {
      torch.charge = Math.max(0, Math.min(1, snap.torch.charge));
      torch.on = snap.torch.on === true && torch.charge > 0;
    }
    // 从物件状态和旧版计数恢复前置任务，再同步已装电池与总闸状态。
    const savedSteps = Array.isArray(snap.quest?.steps) && snap.quest.id === questId ? snap.quest.steps : [];
    if (powerPrerequisite) {
      const feature = powerPrerequisite;
      const objectives = level.props.filter(prop => feature === 'breakers' ? prop.kind === 'breaker' : prop.feature === feature);
      const saved = savedSteps.find(step => step.id === feature);
      const ids = savedObjectiveIds(objectives.map(prop => prop.id), snap.propStates, saved?.done ? objectives.length : saved?.progress ?? 0);
      for (const id of ids) setProp(id, 'active');
      quests.advance(questId, feature, ids.length);
    }
    const savedCells = savedSteps.find(step => step.id === 'cells');
    const completedMains = snap.propStates?.mains === 'active' ||
      (operation !== undefined && savedSteps.some(step => step.id === 'mains' && step.done));
    cells = Math.max(cells, completedMains || savedCells?.done ? BATTERIES_REQUIRED
      : Math.floor(finiteRange(savedCells?.progress, 0, BATTERIES_REQUIRED)));
    if (!powerPrerequisite || quests.isStepDone(questId, powerPrerequisite)) quests.advance(questId, 'cells', cells);
    if (completedMains) quests.complete(questId, 'mains');
    powered = quests.isStepDone(questId, 'mains');

    for (const prop of level.props) {
      if (prop.feature === 'light' && (circuits.get(prop.id) ?? 0) > 0) setProp(prop.id, 'active');
      if (prop.feature === 'valve' && (valves.get(prop.id) ?? 0) > 0) setProp(prop.id, 'active');
    }
    if (powered) {
      setProp('mains', 'active');
      if (map.id === 'level-1') {
        world.setPropEffect(rollupCell ? 'rollup' : 'mains', 1 - shutter / SHUTTER_SECONDS);
        setRollup(shutter === 0);
      }
      if (map.id === 'level-0') world.setPowered(true);
      if (map.id === 'level-2') escape ??= escapeWindow;
      if (map.id !== 'level-1' || shutter === 0) revealExit(false);
    } else {
      shutter = 0;
      escape = undefined;
      exitKey = undefined;
    }
    world.setPropCells('mains', cells);
    // 恢复玩家位置（只在可达格上才用）
    const gx = Math.floor(snap.player.x / CELL_SIZE_METERS);
    const gy = Math.floor(snap.player.z / CELL_SIZE_METERS);
    const reachable = pocketAt(pockets, snap.player) || reachableCells(activeGrid, activeGrid.spawn.x, activeGrid.spawn.y).has(`${gx},${gy}`);
    if (seed === snap.seed && reachable && isWalkable(activeGrid, gx, gy) && (snap.player.x !== 0 || snap.player.z !== 0)) {
      player.x = snap.player.x;
      player.z = snap.player.z;
      restoredPosition = true;
      const restoredPocket = pocketAt(pockets, player);
      if (restoredPocket) document.getElementById('hudLevel')!.textContent = restoredPocket.id === 'shelter' ? '幸存者营地' : '隐藏子层级 · 失落隔间';
    }

    for (const prop of level.props) {
      if (prop.kind !== 'locker' && prop.kind !== 'archive') continue;
      if (prop.feature && !['car', 'alarm-car', 'crate', 'camp'].includes(prop.feature)) continue;
      if (!operation && prop.loot?.some(item => item.id === 'power_cell' || item.id === 'wrench')) continue;
      const pending = snap.remainingLoot?.[prop.id];
      const loot = Array.isArray(pending) ? pending.filter((entry) => entry && typeof entry.id === 'string' && Object.hasOwn(ITEMS, entry.id) &&
          Number.isSafeInteger(entry.count) && entry.count > 0) : [];
      if (prop.kind === 'archive' && snap.propStates?.[prop.id] === 'open') archives.add(archiveKey(prop.id));
      if (snap.propStates?.[prop.id] === 'open' || (prop.kind === 'archive' && !loot.length &&
          (archives.has(archiveKey(prop.id)) || (map.id === 'level-0' && archives.has(prop.id))))) {
        setProp(prop.id, 'open');
        continue;
      }
      if (loot.length) remainingLoot.set(prop.id, loot);
    }
    refreshQuestUi();
    refreshQuestMini();
    refreshHotbar();
    refreshTorch();
  }

  quests.onChange((event) => {
    refreshQuestUi();
    refreshQuestMini();
    if (event.type === 'step-done' || (event.type === 'progress' && event.progress < event.need)) ensureSfx().play('toggle');
    if (event.type === 'step-done') {
      const step = quests.get(event.quest)?.steps.find((st) => st.def.id === event.step);
      if (step) notify(`任务完成：${step.def.text}`, 'good');
    }
    if (event.type === 'quest-done') notify('本层任务全部完成', 'good');
  });

  /** 把当前状态写回存档 */
  // 只统计实际模拟时间，不包含加载、设置、后台挂起。
  let savedThrough = 0;
  function writeCurrentSave(): boolean {
    if (!currentSaveId) return false;
    const delta = Math.max(0, worldAge - savedThrough);
    const prev = getSave(currentSaveId);
    const saved = updateSave(currentSaveId, {
      playTime: (prev?.playTime ?? 0) + delta,
      snapshot: {
        seed,
        levelId: map.id,
        ...(map.style === 'lobby' ? { mapSize: size } : {}),
        sanity,
        operation: { cells, shutter, escape, zeroElapsed, health, exitKey, ...(level2 ? { steamAge } : {}),
          stamina: player.stamina, chocolate: player.chocolate, circuits: Object.fromEntries(circuits), valves: Object.fromEntries(valves) },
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
        radioMessages: [...radioMessages],
        radioRemaining: radioClock.remaining,
        smilerClock: smilerClock.snapshot, ...(earlyLevel ? {explorationPocket: pockets[0]?.id} : {}),
        propStates: Object.fromEntries(propState),
        remainingLoot: Object.fromEntries(remainingLoot),
      },
    });
    if (saved) savedThrough = worldAge;
    return saved;
  }

  // 每 25 秒自动存一次；退出时再存一次
  const autoSaveTimer = window.setInterval(() => {
    if (achievementSavePending) achievementSavePending = !saveUnlocked(unlockedAchievements);
    if (!running || !sessionReady || document.hidden || currentScreen !== 'none' || dying > 0 || cleared || !writeCurrentSave()) return;
    // 右上角短暂提示保存成功
    const tip = document.getElementById('saveTip');
    if (tip) {
      tip.classList.add('show');
      later(() => tip.classList.remove('show'), 1200);
    }
  }, 25000);
  sig.addEventListener('abort', () => window.clearInterval(autoSaveTimer));

  /** 通关结算：用时 / 死亡 / 拾取 / 开启的容器 / 难度，并给一个粗略评级 */
  function renderRunSummary(seconds: number): void {
    const box = document.getElementById('runSummary');
    if (!box) return;
    const mm = Math.floor(seconds / 60);
    const ss = seconds % 60;
    const timeText = mm > 0 ? `${mm} 分 ${ss} 秒` : `${ss} 秒`;
    const diffLabel = DIFFICULTIES[runDifficultyId].label;

    // 评级：零死亡 + 快通关最好，死得多或拖得久往下掉
    // 用累计罚分算，避免「0 死但慢」直接跳过 A 档
    const deaths = runStats.deathCount;
    let penalty = deaths * 2;
    if (seconds > 600) penalty += 1;
    if (seconds > 1200) penalty += 1;
    if (seconds > 1800) penalty += 1;
    const grade = penalty === 0 ? 'S' : penalty <= 2 ? 'A' : penalty <= 5 ? 'B' : 'C';

    // 读档继续时，任务可能已经推进过大半（电池早就装好了），
    // 玩家这局只顾着跑路，结算会出现「拾取 0 件 / 开启容器 0 个」。
    // 光看数字容易被当成统计坏了，所以补一句解释。
    const idleRun = runStats.itemsFound === 0 && runStats.propsOpened === 0;
    const rows: Array<[string, string]> = [
      ['用时', timeText],
      ['死亡', runStats.deathCount === 0 ? '一次都没有' : `${runStats.deathCount} 次`],
      ['拾取物资', `${runStats.itemsFound} 件`],
      ['开启容器', `${runStats.propsOpened} 个`],
      ['难度', diffLabel],
    ];
    box.innerHTML = rows
      .map(([k, v]) => `<div class="run-summary__row"><span>${k}</span><b>${v}</b></div>`)
      .join('')
      + (idleRun ? '<div class="run-summary__note">本局接着存档推进，未开启新容器</div>' : '')
      + `<div class="run-summary__grade">评级 ${grade}</div>`;
    box.classList.remove('hidden');
  }

  function finishLevel(): void {
    // Only commit the escape achievement after progression succeeds.
    // 累加本层用时后按整次运行结算
    const levelElapsedMs = worldAge * 1000;
    const seconds = Math.floor((runStats.elapsedMs + levelElapsedMs) / 1000);
    const next = map.id === 'level-0' ? 'level-1' : map.id === 'level-1' ? 'level-2' : undefined;
    const saveId = currentSaveId;
    const active = saveId ? getSave(saveId) : null;
    if (next && saveId && !active) {
      cleared = false; exitDelay = 0;
      if (exitKey) setProp(exitKey, 'idle');
      quests.resetStep(questId, 'escape');
      notify('无法读取当前档案，未推进关卡。请检查存储后再次推门。', 'warn');
      return;
    }
    if (next && active) {
      const nextMap = getLevel(next);
      if (nextMap?.status === 'open') {
        const nextInventory = inventory.slots.map(stack => stack && stack.id !== 'power_cell' ? { ...stack } : null);
        const advanced = updateSave(active.id, { playTime: active.playTime + Math.max(0, worldAge - savedThrough),
          snapshot: { seed, levelId: next, sanity, player: { x: 0, z: 0, yaw: 0, pitch: 0 },
            inventory: { slots: nextInventory, selected: inventory.selected }, torch: { ...torch },
            quest: { id: questIdFor(nextMap), steps: [] }, archives: [...archives],
            radioMessages: [...radioMessages], radioRemaining: radioClock.remaining } });
        if (advanced) { unlock('first-escape'); runStats.elapsedMs += levelElapsedMs; stop(false); void begin(getSave(active.id), true); return; }
        notify('无法写入存档，已保留关卡进度。请再次推门。', 'warn');
        cleared = false;
        exitDelay = 0;
        if (exitKey) setProp(exitKey, 'idle');
        quests.resetStep(questId, 'escape');
        return;
      }
    }
    unlock('first-escape');
    runStats.elapsedMs += levelElapsedMs;
    stop();
    // 顺序很重要：showMenuScreen 内部会把结算卡片隐藏（防止从其它入口回菜单时
    // 带着上一局成绩），所以必须先切菜单、再填卡片，否则刚写好的内容立刻被藏起来。
    showMenuScreen('你离开了这一层', '再玩一次', `${map.code} · ${map.name}`);
    renderRunSummary(seconds);
    // 不要用 onclick：bindMenu 的委托监听也会响应同一个 [data-action="start"]，
    // 两个处理器同时跑（一个刷新页面、一个开档案列表）。
    // 改成 data 标记，交给 bindMenu 统一处理。
    menu.querySelector<HTMLElement>('[data-action="start"]')!.dataset.again = '1';
    startMenuScene();
    playMenuMusic();
  }
  const input = createInput(canvas, {
    sensitivity: settings.sensitivity / 100,
    defaultSprint: true,
    immersive: () => dvActive,
    enabled: () => currentScreen === 'none' && dying === 0 && !cleared && !portalTransit.active,
  });
  cleanups.push(() => input.dispose());
  resetGameInput = input.reset;
  updateGameSensitivity = input.setSensitivity;
  const amb = ensureAmbient();

  const audio = createAudio({ volume: settings.volume });
  cleanups.push(() => audio.dispose(), () => stopLevelMusic(), () => amb.stopWind(), () => amb.setDucked(false));
  updateGameVolume = audio.setVolume;
  updateGameMix = () => { audio.setMix(settings.stepVolume ?? 1, settings.entityVolume ?? 1, settings.environmentVolume ?? 1); amb.setVolume(settings.volume * (settings.environmentVolume ?? 1)); };
  updateGameMix();
  pauseGameAudio = (paused) => {
    audio.setPaused(paused);
    if (map.id === 'level-0') {
      if (paused || currentScreen !== 'none') levelMusic?.pause();
      else levelMusic?.play();
    }
    if (paused || currentScreen !== 'none' || map.id === 'level-0') amb.stopWind();
    else amb.startWind(map.style);
  };
  // Prepare the music player without playing underneath the loading screen.
  if (map.id === 'level-0') prepareLevelZeroMusic();
  else stopLevelMusic();
  pauseGameAudio(true);

  applyDebugUi();
  refreshStamina();
  refreshSanity();
  updatePerformanceLabel();

  const crouchButton = document.getElementById('btnCrouch');
  const torchButton = document.getElementById('btnTorch');
  let crouching = false;
  let activeHideSpot: HideSpot | null = null;
  let hideBlend = 0;
  /** Level 2 keeps its existing hiding rules. Level 0/1 track actual pursuers. */
  let hideRestTimer = 0;
  const hideEscape = createHideEscape<EntityState>();
  function capturePursuers(): void {
    if (earlyLevel) hideEscape.begin([entity,secondEntity].filter((e): e is EntityState => !!e && e.mode === 'chase'));
  }
  /** 洞口探头：以洞口正前方为 0，左右各 54°（比原来的 34° 明显得多） */
  const PEEK_LIMIT = 0.95;
  let hideTransition: { spot: HideSpot; entering: boolean; elapsed: number; fromX: number; fromZ: number; fromYaw: number } | null = null;
  let crouchKeyWasDown = false;
  const hideCooldowns = new Map<string, number>();

  refreshCrouchUi = updateCrouchButton;
  // 初始化时先刷一次：否则蹲下键文字会留着上一局的「离开」/「进入中」
  updateCrouchButton();
  exitHidingForFlight = () => {
    if (activeHideSpot && !hideTransition) toggleCrouchOrHide();
  };

  function updateCrouchButton(): void {
    crouchButton?.classList.toggle('on', crouching || !!activeHideSpot || !!hideTransition);
    const label = godMode ? '下降'
      : hideTransition ? (hideTransition.entering ? '进入中' : '离开中') : activeHideSpot ? '离开' : '蹲下';
    const span = crouchButton?.querySelector('span');
    if (span) span.textContent = label;
    crouchButton?.setAttribute('aria-label', label);
    crouchButton?.setAttribute('aria-pressed', String(crouching || !!activeHideSpot || !!hideTransition));
  }

  function toggleCrouchOrHide(): void {
    if (dying > 0 || cleared || hideTransition || portalTransit.active) return;
    if (activeHideSpot) {
      hideEscape.clear();
      hideTransition = { spot: activeHideSpot, entering: false, elapsed: 0, fromX: player.x, fromZ: player.z, fromYaw: yaw };
      crouching = false;
      audio.cue('door');
      updateCrouchButton();
      return;
    }
    const spot = level.hideSpots.find((candidate) => canEnterHideSpot(player, yaw, candidate) &&
      isWalkableSegment(activeGrid, player.x, player.z, candidate.entryX, candidate.entryZ));
    if (spot) {
      if ((hideCooldowns.get(spot.id) ?? 0) > 0) {
        notify('这个洞口还未冷却', 'warn');
        return;
      }
      capturePursuers();
      hideTransition = { spot, entering: true, elapsed: 0, fromX: player.x, fromZ: player.z, fromYaw: yaw };
      crouching = true;
      audio.cue('locker');
      updateCrouchButton();
      return;
    }
    crouching = !crouching;
    updateCrouchButton();
  }

  /**
   * Level 0/1: only recorded pursuers resume patrol after ten seconds.
   * Level 2: keep the original five-second escape behavior.
   */
  function repelEntities(targets = [entity, secondEntity].filter((e): e is EntityState => !!e)): void {
    if (!targets.length) return;
    let moved = 0;
    for (const active of targets) {
      if (earlyLevel) {
        active.mode='patrol'; active.alert=active.memory=0; active.lastKnown=null; active.searchTime=0;
        const start={x:Math.floor(active.x/CELL_SIZE_METERS),y:Math.floor(active.z/CELL_SIZE_METERS)};
        const reach=reachableCells(activeGrid,start.x,start.y);
        const choices=[...reach].filter(([key,steps])=>{
          if(steps<4 || steps>12) return false;
          const [x,y]=key.split(',').map(Number) as [number,number];
          return Math.hypot((x+.5)*CELL_SIZE_METERS-player.x,(y+.5)*CELL_SIZE_METERS-player.z)>12;
        });
        const target=choices[Math.floor(Math.random()*choices.length)];
        const [x,y]=target ? target[0].split(',').map(Number) as [number,number] : [start.x,start.y];
        active.path=target ? findPath(activeGrid,start,{x,y}) : []; active.pathIndex=0; active.repel=0;
        moved++;
        continue;
      }
      const gx = Math.floor(player.x / CELL_SIZE_METERS);
      const gz = Math.floor(player.z / CELL_SIZE_METERS);
      const far: Array<{ x: number; y: number; dist: number }> = [];
      const radius = 22;
      for (let y = gz - radius; y <= gz + radius; y += 1) {
        for (let x = gx - radius; x <= gx + radius; x += 1) {
          if (!isWalkable(activeGrid, x, y)) continue;
          const wx = (x + 0.5) * CELL_SIZE_METERS;
          const wz = (y + 0.5) * CELL_SIZE_METERS;
          const meters = Math.hypot(wx - player.x, wz - player.z);
          // 20~26 米之间挑：足够远，又不至于跑出地图
          if (meters >= 20 && meters <= 26) far.push({ x, y, dist: meters });
        }
      }
      if (!far.length) continue;
      const pick = far[Math.floor(Math.random() * far.length)]!;
      active.x = (pick.x + 0.5) * CELL_SIZE_METERS;
      active.z = (pick.y + 0.5) * CELL_SIZE_METERS;
      active.path.length = 0;
      active.pathIndex = 0;
      active.mode = 'patrol';
      active.alert = 0;
      active.memory = 0;
      active.lastKnown = null;
      moved += 1;
    }
    if (moved) notify(earlyLevel ? '它们似乎放弃搜寻了……' : '它们暂时走远了', 'good');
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
        unlock('first-hide');
        notify('按住屏幕左右拖动可以探头观察', 'info');
      } else {
        hideCooldowns.set(transition.spot.id, 20);
        activeHideSpot = null;
        hideBlend = 0;
      }
      hideTransition = null;
      updateCrouchButton();
    }
  }

  hideBtn?.addEventListener('click', () => {
    if (currentScreen !== 'none' || dying > 0 || godMode || cleared || portalTransit.active) return;
    // 已经在洞里：按这个键就出来
    if (activeHideSpot && !hideTransition) {
      toggleCrouchOrHide();
      return;
    }
    if (hideTransition) return;
    // 不看朝向，直接挑最近的可用洞口 —— 按钮出现的前提就是站在洞边
    const nearest = level.hideSpots
      .filter((spot) => Math.hypot(player.x - spot.entryX, player.z - spot.entryZ) < 1.35 &&
        (hideCooldowns.get(spot.id) ?? 0) <= 0 && isWalkableSegment(activeGrid, player.x, player.z, spot.entryX, spot.entryZ))
      .sort((a, b) => Math.hypot(player.x - a.entryX, player.z - a.entryZ) - Math.hypot(player.x - b.entryX, player.z - b.entryZ))[0];
    if (!nearest) {
      notify('附近没有可以进入的洞口', 'warn');
      return;
    }
    capturePursuers();
    hideTransition = { spot: nearest, entering: true, elapsed: 0, fromX: player.x, fromZ: player.z, fromYaw: yaw };
    crouching = true;
    audio.cue('locker');
    updateCrouchButton();
  }, { signal: sig });

  crouchButton?.classList.remove('on');
  function setTorchOn(on: boolean): void {
    torch.on = on && torch.charge > 0;
    on = torch.on;
    world.setTorch(on);
    torchButton?.classList.toggle('on', on);
    torchButton?.setAttribute('aria-pressed', String(on));
    refreshTorch();
  }
  // Explicit state synchronizes rendering and persisted equipment.
  setTorchOn(torch.on);

  // 上帝模式：蹲下键按住 = 下降（松开悬停）；正常模式：点击切换蹲下 / 进出洞口
  crouchButton?.addEventListener('pointerdown', (event) => {
    if (!godMode) return;
    event.preventDefault();
    flyLift = -1;
    crouchButton.classList.add('on');
  }, { signal: sig });
  const endDescend = (): void => {
    if (flyLift !== -1) return;
    flyLift = 0;
    crouchButton?.classList.remove('on');
  };
  crouchButton?.addEventListener('pointerup', endDescend, { signal: sig });
  crouchButton?.addEventListener('pointercancel', endDescend, { signal: sig });
  crouchButton?.addEventListener('pointerleave', endDescend, { signal: sig });
  crouchButton?.addEventListener('click', (event) => {
    // 上帝模式下这次点击已经用于下降，不再触发蹲下/躲藏
    if (godMode) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    toggleCrouchOrHide();
  }, { signal: sig });
  hudSession.toggleTorch = () => {
    if (dying > 0 || cleared || portalTransit.active || hideTransition) return false;
    if (torch.charge <= 0) { notify('手电筒没电了', 'warn'); return false; }
    setTorchOn(!torch.on);
    audio.cue('switch');
    // Auto-save and exit save persist this state without synchronous storage on touch.
    return true;
  };
  torchButton?.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || currentScreen !== 'none') return;
    event.preventDefault();
    hudSession.toggleTorch?.();
  }, { signal: sig });
  // Keyboard and accessibility-generated clicks, not the synthetic touch click.
  torchButton?.addEventListener('click', (event) => {
    if (event.detail === 0 && !(event as PointerEvent).pointerType && !(event as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents && currentScreen === 'none') hudSession.toggleTorch?.();
  }, { signal: sig });

  exitCurrent = () => {
    if (cleared) { notify('正在离开当前层级', 'info'); return false; }
    if (currentSaveId && !writeCurrentSave()) {
      notify('存档失败，已保留当前对局', 'warn');
      return false;
    }
    stop(false);
    return true;
  };

  let last = performance.now();
  let raf = 0;
  cleanups.push(() => { if (raf) cancelAnimationFrame(raf); raf = 0; });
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
      try { navigator.vibrate?.(0); } catch { /* unsupported */ }
      sanityOverlay.hide();
      input.reset();
      flyLift = 0;
      pauseGameAudio?.(true);
      if (sessionReady && dying === 0 && !cleared) writeCurrentSave();
      if (raf) cancelAnimationFrame(raf);
      hudElapsed = 0; hudFrames = 0;
      raf = 0;
    } else if (raf === 0 && sessionReady && !sig.aborted) {
      pauseGameAudio?.(currentScreen !== 'none' && currentScreen !== 'cutscene');
      last = performance.now();
      nextRender = 0;
      raf = requestAnimationFrame(loop);
    }
  }

  function stop(save = true): void {
    if (sig.aborted) return;
    try { if (save && dying === 0 && sessionReady) writeCurrentSave(); }
    catch (error) { logError('session-save', error); }
    finally { release(); }
    survivalStatus.hidden = true;
  }

  function beginDeath(cause: DeathCause): void {
    if (dying > 0 || cleared) return;
    scareLeft = 0; smilerLeft=0; randomSmiler.hidden=true; setDV(false); world.setSmilerBlackout(); if (earlyLevel) world.setNightmare(); world.setScareShadow(); world.setScareLight(1);
    runStats.deathCount += 1;
    dangerReason = cause;
    vibrate([100, 60, 130]);
    dying = 0.0001;
    showScreen('cutscene');
    audio.impact(cause === 'bacteria' ? 'bacteria' : undefined);
  }

  function showDeathTape(): void {
    // 全屏蓝屏：不再播录像带，也不再画电视机外壳。
    // 只保留死亡原因、存活时长与两个操作按钮。
    const reason = document.getElementById('deathReason');
    if (reason) reason.textContent = CAUSE_LABELS[dangerReason];
    const advice = document.getElementById('deathAdvice');
    if (advice) advice.textContent = `${DEATH_ADVICE[dangerReason]} · 本层存活 ${Math.floor(worldAge)} 秒`;
    const end = document.getElementById('deathEnd');
    if (end) end.textContent = 'End of M.E.G. Tape';
    deathSaveId = currentSaveId;
    runStats.elapsedMs += worldAge * 1000;
    stop(false);
    showScreen('deathTape');
    document.querySelector<HTMLButtonElement>('[data-action="tape-retry"]')?.focus({ preventScroll: true });
  }

  function contextLost(event: Event): void {
    event.preventDefault();
    stop();
    showError('图形连接中断', new Error('WebGL 2 已断开，请重新加载以恢复画面。'));
  }

  const steamSources = level.props.filter((prop): prop is PropDef & { wall: NonNullable<PropDef['wall']> } =>
    prop.feature === 'steam' && !!prop.wall);
  const steamVisuals = new Map<string, number>();
  const steamCutoffs = steamSources.map(source => findControl('valve', source.circuit));
  const anomaly = findControl('anomaly');
  const alarmCars = level.props.filter(p => p.feature === 'alarm-car');
  const parkingCars = level.props.filter(p => p.feature === 'car' || p.feature === 'alarm-car');
  let nextAlarmSound = 0;
  let nextSteamSound = 0;
  let nextSteamVibration = 0;
  let nextGateSound = 0;
  let lastStatus = '';
  function updateOperations(dt: number, speed: number, hiding: boolean, before: { x: number; z: number }): void {
    worldAge += dt;
    const steamFrameStart = steamAge;
    steamAge += dt;
    let status = '';
    let closingValve: { id: string; after: number } | undefined;
    if (valveWork) {
      const { def } = valveWork;
      if (Math.hypot(player.x - def.x, player.z - def.z) > def.radius + 0.2 ||
          selectedItem(inventory)?.id !== 'wrench') valveWork = undefined;
      else {
        const workLeft = valveWork.remaining;
        valveWork.remaining -= dt;
        if (valveWork.remaining <= 0) {
          valveWork = undefined;
          setProp(def.id, 'active');
          signal(def, 0.85);
          if (def.feature === 'isolation') {
            const ok = quests.advance(questId, 'isolation');
            const done = isolationClosed();
            if (quests.isStepDone(questId, 'isolation')) {
              quests.advance(questId, 'cells', cells);
              audio.cue('alarm');
              notify('两处主回路隔离阀已关闭。去应急控制系统装电池。', 'good');
            } else if (ok) {
              notify(`主回路隔离阀已关闭（${done}/2）。还有一处。`, 'good');
            } else {
              // 理论上不该走到这里：说明这个阀门重复交互或者步骤已锁
              notify('这个阀门已经关过了。', 'warn');
            }
          } else {
            closingValve = { id: def.id, after: workLeft };
            notify('截止阀已关闭。它会缓慢回弹，支线不推进主线任务。', 'info');
          }
        }
        status = '正在关闭阀门';
      }
    }
    for (const [id, charge] of circuits) {
      if (charge > 0 && charge <= dt) { circuits.set(id, -LIGHT_RECHARGE + (dt - charge)); setProp(id, 'idle'); }
      else if (charge !== 0) circuits.set(id, charge > 0 ? charge - dt : Math.min(0, charge + dt));
    }
    world.setCircuits(circuits);
    if (speed > 3.8) for (const car of alarmCars) {
      if (Math.hypot(player.x - car.x, player.z - car.z) < 1.25 && Math.random() < dt * 2.5) startAlarm(car);
    }
    for (const [id, until] of alarms) {
      if (worldAge < until) world.setPropEffect(id, Math.sin(worldAge * 13) > 0 ? 1 : 0);
      else { alarms.delete(id); world.setPropEffect(id, 0); }
    }
    if (alarms.size) status = '汽车警报已触发 · 离开车辆或找掩体';
    if (alarms.size && worldAge >= nextAlarmSound) {
      nextAlarmSound = worldAge + 1.15;
      for (const id of alarms.keys()) {
        const car = alarmCars.find(p => p.id === id)!;
        audio.cue('alarm', car);
        signal(car, 2.2);
      }
    }
    if (shutter > 0) {
      shutter = escapeRemaining(shutter, dt);
      status = `卷帘门开启中 · ${Math.ceil(shutter)} 秒`;
      world.setPropEffect(rollupCell ? 'rollup' : 'mains', 1 - shutter / SHUTTER_SECONDS);
      if (worldAge >= nextGateSound) {
        nextGateSound = worldAge + 1.4;
        const control = level.props.find(p => p.id === 'mains')!;
        signal(control, 2.6);
        audio.cue('pipe', control);
      }
      if (shutter === 0) { setRollup(true); revealExit(); }
    }
    if (escape !== undefined) {
      escape = escapeRemaining(escape, dt);
      status = `蒸汽过载倒计时 · ${Math.ceil(escape)} 秒`;
      if (escape <= 1e-8 && !godMode) { beginDeath('steam'); return; }
    }
    const emergency = quests.isStepDone(questId, 'isolation');
    let heat = 0, jetExposure = 0;
    for (const [index, source] of steamSources.entries()) {
      const cutoff = steamCutoffs[index];
      const closedLeft = cutoff ? valves.get(cutoff.id) ?? 0 : 0;
      const closesAfter = closingValve && cutoff?.id === closingValve.id ? closingValve.after : undefined;
      const phase = closedLeft > dt || closesAfter !== undefined ? 'cooldown' : steamPhase(steamAge, index, emergency);
      const visual = phase === 'jet' ? 1 : phase === 'warning' ? 0.24 : phase === 'pressure' ? 0.10 : 0;
      const previousVisual = steamVisuals.get(source.id);
      if (previousVisual === undefined || Math.abs(previousVisual - visual) > GAME_CONFIG.steam.visualUpdateEpsilon) {
        world.setPropEffect(source.id, visual);
        steamVisuals.set(source.id, visual);
      }
      const near = Math.hypot(player.x - source.x, player.z - source.z);
      if (near < GAME_CONFIG.operations.steamReach && phase === 'jet') heat = Math.max(heat, 1 - near / GAME_CONFIG.operations.steamReach);
      if (near < GAME_CONFIG.operations.steamReach && phase === 'warning' && worldAge > nextSteamSound) {
        nextSteamSound = worldAge + 1.1;
        audio.cue('steam', source);
      }
      if (!hiding && !godMode && closedLeft < dt) {
        const exposure = steamExposureSeconds(source, before, player, steamFrameStart, steamAge, index, emergency,
          steamFrameStart + closedLeft, closesAfter === undefined ? steamAge : steamFrameStart + closesAfter);
        if (exposure > 0) {
          if (worldAge >= nextSteamVibration) { vibrate(65); nextSteamVibration = worldAge + .7; }
          jetExposure = Math.max(jetExposure, exposure);
          if (!status) status = '高压蒸汽 · 立即离开喷射区';
        }
      }
    }
    for (const [id, closed] of valves) {
      if (closed <= dt) { valves.delete(id); setProp(id, 'idle'); }
      else valves.set(id, closed - dt);
    }
    if (closingValve) valves.set(closingValve.id, VALVE_SECONDS - (dt - closingValve.after));
    health = steamHealth(health, jetExposure, diff.steamDamagePerSecond);
    world.setEmergency(emergency, heat);
    if (anomaly && !hiding) {
      const meters = Math.hypot(player.x - anomaly.x, player.z - anomaly.z);
      if (meters < 6) status = '前方信号异常 · 请退回主通道';
      world.setPropEffect(anomaly.id, meters < 6 ? Math.max(0.08, Math.sin(worldAge * 9) * 0.6) : 0);
      if (!godMode && meters < 0.72 && isWalkableSegment(activeGrid, player.x, player.z, anomaly.x, anomaly.z)) beginDeath('anomaly');
    }
    if (nightmareStatus) status = status ? `${status} | ${nightmareStatus}` : nightmareStatus;
    if (health < 1 && map.id === 'level-2' && !status) status = `蒸汽损伤 · 剩余生命 ${Math.max(0, Math.ceil(health * 100))}%`;
    if (health <= 0 && !godMode) beginDeath('steam');
    if (dying > 0) return;
    if (sanity === 0) status = `理智耗尽 · ${Math.max(0, Math.ceil(SANITY_COUNTDOWN - zeroElapsed))} 秒内饮用杏仁水`;
    if ((player.chocolate ?? 0) > 0 && !status) status = `巧克力增益 · ${Math.ceil(player.chocolate!)} 秒`;
    if (status !== lastStatus) {
      survivalStatus.textContent = status;
      survivalStatus.hidden = !status;
      lastStatus = status;
    }
  }

  let nextRender = 0;

  function loop(now: number): void {
    raf = 0;
    if (sig.aborted || document.hidden) return;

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
      hudElapsed = 0; hudFrames = 0;
      raf = requestAnimationFrame(loop);
      return;
    }

    try {
      if (frameTime > 0) {
        const dt = Math.min(frameTime, 0.1);
        if (cleared) {
          exitDelay -= dt;
          if (exitDelay <= 0) {
            finishLevel();
            if (sig.aborted) return;
          } else {
            // Keep drawing while the exit leaf opens; stop gameplay simulation and damage.
            world.render(player, yaw, pitch, entity, dt, 0, hideBlend);
            raf = requestAnimationFrame(loop); return;
          }
        }
        if (portalTransit.active) {
          world.render(player, yaw, pitch, entity, dt, 0, hideBlend);
          portalTransit.advance(dt);
          raf = requestAnimationFrame(loop);
          return;
        }
        if (dying > 0) {
          dying += dt;
          const creature = dangerReason === 'bacteria' || dangerReason === 'hound' || dangerReason === 'skinstealer' || dangerReason === 'wanderer';
          world.setSubject(dangerReason);
          // 处决期间每帧执行：直接按 kind 取，避免建数组和闭包。
          const subject = !creature ? undefined
            : entity?.kind === dangerReason ? entity
            : secondEntity?.kind === dangerReason ? secondEntity : undefined;
          world.render(player, yaw, pitch, subject, dt, dying);
          // 死亡界面改成全屏蓝屏后不再播录像带，这里也就不需要每帧抓帧了
          if (dying >= GRAB_DURATION) {
            showDeathTape();
            return;
          }
          raf = requestAnimationFrame(loop);
          return;
        }
        const look = input.takeLook();
        if (activeHideSpot && !hideTransition) {
          // 洞口探头：基准是「朝向洞口」，允许左右各偏 34° 观察附近。
          // 不出这个范围，因为相机在墙体内部，偏太多会看到背板。
          const base = hideViewYaw(activeHideSpot);
          const offset = Math.atan2(Math.sin(yaw - base), Math.cos(yaw - base));
          const next = Math.max(-PEEK_LIMIT, Math.min(PEEK_LIMIT, offset + look.yaw));
          yaw = base + next;
          // 探头时俯仰也收窄，避免看到凹室内部
          pitch = Math.max(-0.28, Math.min(0.42, pitch + look.pitch * 0.8));
        } else {
          yaw += look.yaw;
          pitch = Math.max(-1.2, Math.min(1.2, pitch + look.pitch));
        }
        // 上帝模式下蹲下键兼作下降，不再触发蹲下/躲藏；
        // 否则一旦躲进洞口，stepPlayer 会被 hidden 分支跳过，人就没法飞了。
        if (!godMode && input.state.crouch && !crouchKeyWasDown) toggleCrouchOrHide();
        crouchKeyWasDown = !!input.state.crouch;
        advanceHideTransition(dt);
        const hiding = !!activeHideSpot || !!hideTransition;
        const before = { x: player.x, z: player.z };
        // 上帝模式下不冻结移动：godMode 下蹲下键被拿去当下降键，
        // 无法再触发退出躲藏；如果再跳过 stepPlayer，飞行和移动都会失灵，
        // 人就永久卡在洞里。这里让上帝模式始终走正常移动分支。
        const frozenByHiding = hiding && !godMode;
        const result = frozenByHiding ? { hitX: false, hitZ: false, speed: 0 } : stepPlayer(activeGrid, player, {
          forward: input.state.forward,
          strafe: input.state.strafe,
          yaw,
          sprint: input.state.sprint,
          crouch: crouching,
          noclip: godMode,
          lift: flyLift,
        }, dt);
        // 上帝模式：体力在这里锁（stepPlayer 已经扣完，下一帧也不会累加）
        if (godMode) {
          player.stamina = 1;
          player.exhausted = false;
        }

        let speed = result.speed;
        if (hiding && player.chocolate) player.chocolate = Math.max(0, player.chocolate - dt);

        // 躲进洞里：体力快速回复，同时启动「脱身」计时
        if (hiding) {
          player.stamina = Math.min(1, player.stamina + dt * 0.55);
          if (earlyLevel) {
            const released = hideEscape.advance(dt, !!activeHideSpot && !hideTransition && !godMode);
            if (released.length) repelEntities(released);
          } else {
            hideRestTimer += dt;
            if (hideRestTimer >= 5) {
              hideRestTimer = -999;   // Level 2 original behavior
              repelEntities();
            }
          }
        }
        else hideRestTimer = 0;
        for (const car of parkingCars) {
          const nx = -car.wall!.dx; const nz = -car.wall!.dz;
          const x = car.x + nx*.58; const z = car.z + nz*.58;
          const px = player.x - x; const pz = player.z - z;
          if (!hiding && !godMode && Math.abs(px*nx+pz*nz) < .72 && Math.abs(px*nz-pz*nx) < 1.31) {
            if (car.feature === 'alarm-car' && speed > 3.6 && Math.random() < .48) startAlarm(car);
            player.x = before.x; player.z = before.z;
            player.vx = player.vz = player.actualSpeed = speed = 0;
            break;
          }
        }
        const inPocket = pocketAt(pockets, player);
        attackedThisFrame = false;
        tickHeart(dt);
        // 成就：累计水平位移
        if (!unlockedAchievements.has('first-step') && !godMode && !hiding) {
          achievementTravelled += Math.hypot(player.x - before.x, player.z - before.z);
          if (achievementTravelled >= FIRST_STEP_METERS) unlock('first-step');
        }
        // 蹲着几乎没声，跑动最响
        const loudness = hiding ? 0 : player.crouching
          ? (speed < 0.2 ? 0 : 0.12)
          : (speed < 0.3 ? 0 : Math.min(1, speed / DEFAULT_PLAYER_CONFIG.runSpeed));
        const lights = world.getAudioLights(player.x, player.z);
        const delta = dt;
        const lit = world.isNightmareLit(player.x, player.z, player, yaw, pitch);
        const allowBacteriaSpawn = !level2 || bacteriaDarkGate.advance(delta, !lit && !inPocket && !hiding && !godMode && smilerLeft <= 0);
        // 被实体追逐时按本局难度每秒扣 1/3/6 点（替代普通消耗）。
        // 用上一帧的实体状态判断（此时本帧的 stepEntity 还没跑），差一帧无所谓。
        const chasedNow = !inPocket && !godMode && (entity?.mode === 'chase' || secondEntity?.mode === 'chase');
        if (chasedNow) {
          sanity = chaseDrain(sanity, delta, runDifficultyId, true);
        } else sanity = stepSanity(sanity, delta, inPocket?.safe ? diff.sanityDrain * .25 : diff.sanityDrain);
        // 上帝模式：理智锁定要放在 stepSanity 之后 —— 放在前面会被这一步直接覆盖掉，
        // 表现为开着上帝模式理智还在往下掉。
        if (godMode) {
          sanity = 1;
          zeroElapsed = 0;
        }
        const sanityLost = sanity === 0;
        zeroElapsed = sanityLost ? zeroElapsed + delta : 0;

        if (zeroElapsed >= SANITY_COUNTDOWN) {
          beginDeath('sanity');
          raf = requestAnimationFrame(loop);
          return;
        }
        const spot = activeHideSpot ?? hideTransition?.spot;
        if (spot) { lastHideExit = { x: spot.entryX, z: spot.entryZ }; lastHideUntil = worldAge + 22; }
        const protectedExit = worldAge <= lastHideUntil ? lastHideExit : undefined;
        const observer = lastHideExit && hiding ? lastHideExit : player;
        if (!sanityLost && !inPocket) {
          entity = encounter.advance(delta, observer, yaw, protectedExit, allowBacteriaSpawn);
          secondEntity = secondEncounter?.advance(delta, observer, yaw, protectedExit);
          if (entity || secondEntity) canvas.dataset.encounter = 'active';
        }
        const concealed = hiding && (earlyLevel || !isWalkable(activeGrid, Math.floor(player.x / CELL_SIZE_METERS), Math.floor(player.z / CELL_SIZE_METERS)));
        updateOperations(dt, speed, concealed, before);
        if (dying > 0) { raf = requestAnimationFrame(loop); return; }
        // 每帧执行：实体最多两个，直接顺序处理，避免 filter/map/some 产生临时数组和闭包。
        const sanityLostNow = sanityLost;
        const passOne = sanityLostNow || inPocket ? undefined : entity;
        const passTwo = sanityLostNow || inPocket ? undefined : secondEntity;
        // 用 nightmare 自身记录的 active 状态（本帧的 advance 还没跑）
        const nightmareOnStage = !!nightmare?.active;
        for (const active of [passOne, passTwo]) {
          if (!active) continue;
          // 互斥：梦魇正在台上时，实体不会被强制拉进追逐。
          // 暂停细菌 AI，避免注视五秒期间被另一个实体强制击杀。
          if (escape !== undefined && active.spawnProtection <= 0 && !hiding && !nightmareOnStage) {
            active.mode = 'chase';
            active.memory = 3;
            active.lastKnown = { x: player.x, z: player.z };
          } else if (nightmareOnStage) {
            if (active.mode === 'chase' || active.mode === 'grab') active.mode = 'investigate';
            active.alert = Math.min(active.alert, 0.5);
            active.memory = 0; active.grabbed = false;
            continue;
          }
          const event = stepEntity(activeGrid, active, player, loudness, dt, entityConfig(active.kind, lit, diff),
            interactionSounds, concealed, concealed && (!earlyLevel || hideEscape.has(active)) ? lastHideExit : undefined, player.flyY ?? 0, crouching, earlyLevel && hideEscape.has(active));
          // 上帝模式：抓取判定整条跳过。否则站在地面上开上帝模式照样被抓死
          // （之前只有飞高 >2.5m 才免疫，等于「上帝模式」在平地没用）。
          behaviour.observe(active === secondEntity ? `${active.kind}-2` : active.kind, active.mode, worldAge, Math.hypot(active.x - player.x, active.z - player.z));
          if (active.mode === 'chase' || event.grabbed) unlock('first-scare');
          if (event.grabbed && !nightmareOnStage && !cleared && !godMode && dying === 0) {
            attackedThisFrame = true;
            const outcome = rescue.onAttack();
            if (outcome !== 'unprotected') {
              repelAfterAttack(activeGrid, active, player);
              hitFlash = 1;
              if (heartRow) heartRow.dataset.zone = 'danger';
              if (outcome === 'activated') {
                vibrate([70, 30, 45]);
                showRescueText('殊死一搏');
                notify('殊死一搏 · 10 秒实体攻击保护', 'warn');
              }
              continue;
            }
            const start = (active === secondEntity ? secondEncounter : encounter)?.spawn;
            if (start) recentDefeats.set(encounterKey, { spawnedAt: start, caughtAt: { x: player.x, z: player.z } });
            beginDeath(active.kind);
            break;
          }
        }
        if (dying > 0) { raf = requestAnimationFrame(loop); return; }
        // Only evaluate the non-contact rescue after both entity attack checks.
        if (rescue.onHeartRate(heartRate, !attackedThisFrame && !godMode && !cleared && !inPocket && !hiding && !sanityLost && !nightmareOnStage)) {
          player.stamina = Math.max(player.stamina, WILL_STAMINA_FLOOR);
          player.exhausted = false;
          unlock('last-stand'); // Preserve the old achievement ID and existing unlocks.
          showRescueText('我还不能在这里倒下');
        }
        // 最近实体与追逐混合度：单次遍历算出，距离只开方一次。
        let visibleEntity: EntityState | undefined;
        let nearestSq = Infinity;
        let chaseMix = 0;
        let chasingEntity: EntityState | undefined;
        let chasingSq = Infinity;
        let bacteriaChase = false;
        for (const active of [passOne, passTwo]) {
          if (!active) continue;
          const dx = active.x - player.x;
          const dz = active.z - player.z;
          const distanceSq = dx * dx + dz * dz;
          if (distanceSq < nearestSq) { nearestSq = distanceSq; visibleEntity = active; }
          if (active.mode === 'chase') {
            chaseMix = 1;
            if (active.kind === 'bacteria') bacteriaChase = true;
            if (distanceSq < chasingSq) { chasingSq = distanceSq; chasingEntity = active; }
          }
          else if (chaseMix < 1 && active.mode === 'search') {
            chaseMix = Math.max(chaseMix, 1 - (active.searchTime ?? 0) / 9);
          }
        }
        interactionSounds.length = 0;
        const dist = visibleEntity ? Math.sqrt(nearestSq) : Infinity;
        const audioThreat = chasingEntity ?? visibleEntity;
        const audioDist = chasingEntity ? Math.sqrt(chasingSq) : dist;
        // threatWalls：隔墙数缓存，0.15 秒刷新一次；更换目标立即刷新。
        threatWallTimer -= dt;
        if (threatWallTimer <= 0 || audioThreat !== lastAudioThreat) {
          lastAudioThreat = audioThreat;
          threatWallTimer = 0.15;
          threatWalls = audioThreat && audioDist <= 40
            ? countWalls(activeGrid, player.x, player.z, audioThreat.x, audioThreat.z)
            : 2;
        }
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

        // 躲藏按钮：附近有可进的洞口就显示，进洞后隐藏
        if (hideBtn) {
          // 贴近洞口约 1 米才出现（原来 2.4 米，走远一点也亮着，容易误以为是常驻按钮）
          const usableSpot = !activeHideSpot && !hideTransition && !godMode &&
            level.hideSpots.some((spot) => Math.hypot(player.x - spot.entryX, player.z - spot.entryZ) < 1.15 &&
              (hideCooldowns.get(spot.id) ?? 0) <= 0 && isWalkableSegment(activeGrid, player.x, player.z, spot.entryX, spot.entryZ));
          hideBtn.classList.toggle('hidden', !usableSpot);
        }
        interactElapsed += dt;
        if (interactElapsed >= 1 / 60) {
          const target = registry.update(activeGrid, player.x, player.z, yaw, interactElapsed);
          interactElapsed = 0;
          currentTarget = hiding ? null : target;
        }
        if (hiding) currentTarget = null;
        if (interactBtn) {
          const label = currentTarget?.label ?? '交互';
          if (label !== lastInteractLabel) {
            lastInteractLabel = label;
            if (interactLabel) interactLabel.textContent = label;
            interactBtn.setAttribute('aria-label', label);
            interactBtn.classList.toggle('on', currentTarget !== null);
            // 准星外圈跟着张开/收拢
            reticle?.classList.toggle('is-active', currentTarget !== null);
          }
        }

        // 手电耗电（每帧只改数值，UI 按 4% 步进刷新，避免每帧重排）
        if (torch.on) {
          // 手电耐久翻倍：0.6%/秒 → 0.3%/秒，满电从 166 秒延长到 333 秒
          torch.charge = Math.max(0, torch.charge - dt * 0.003);
          if (torch.charge <= 0) {
            setTorchOn(false);
            refreshTorch();
          } else {
            const percent = Math.round(torch.charge * 100);
            if (percent !== lastTorchStep) {
              lastTorchStep = percent;
              refreshTorch();
            }
          }
        }

        refreshStamina(dt);
        refreshSanity();

        // 梦魇只在「玩家不能操作」的状态下暂停：
        // 之前还加了 chaseMix < 0.1 和 !cleared，等于有实体在追、或拉闸之后
        // 整段时间都刷不出来，Level 2 几乎见不到它。
        // Level 2 黑暗持续满足条件即可刷新；细菌追逐不会阻止梦魇出生。
        const entityChasing = entity?.mode === 'chase' || secondEntity?.mode === 'chase';
        const canInteractNightmare = !inPocket && !sanityLost && !hiding && !godMode && dying === 0 && !cleared;
        const canSpawnNightmare = canInteractNightmare && smilerLeft <= 0;
        const apparition = nightmare?.advance(delta, { x: player.x, z: player.z, yaw, pitch, eyeY: Number.isFinite(world.camera.position.y) ? world.camera.position.y : EYE_HEIGHT },
          canSpawnNightmare, canInteractNightmare, isNightmareLit);
        const presence = inPocket ? undefined : apparition?.presence;
        if (apparition?.spawned) {
          audio.cue('dream', { x: presence?.x ?? player.x, z: presence?.z ?? player.z });
        }
        nightmareStatus = presence
          ? `梦魇 · 注视 ${Math.floor(presence.gazeSeconds)}/${NIGHTMARE_GAZE_SECONDS} 秒 · 别靠近` : '';
        if (!earlyLevel) world.setNightmare(presence);
        if (apparition?.banished) unlock('nightmare-banished');
        if (!inPocket && apparition?.killed) { beginDeath('nightmare'); raf = requestAnimationFrame(loop); return; }
        hitFlash = Math.max(0, hitFlash - dt * 1.6);
        // 殊死一搏期间画面边缘泛红；被硬扛那一下更强
        world.setHeat?.(Math.max(rescue.protection > 0 ? 0.32 : 0, hitFlash));
        canvas.classList.toggle('sanity-dim', zeroElapsed > 0);
        canvas.style.setProperty('--sanity-brightness', String(Math.max(.17, 1 - zeroElapsed / SANITY_COUNTDOWN * .83)));
        if (dvActive && tapeSecond !== Math.floor(worldAge)) { tapeSecond = Math.floor(worldAge); dvTime.textContent = tapeTime(tapeSecond); }
        // Optional scares use gameplay time and never spawn an attacking entity.
        interferenceLeft = Math.max(0, interferenceLeft - dt);
        if (interferenceLeft <= 0 && hiddenPortal) { world.setPropVisible(hiddenPortal, true); hiddenPortal = undefined; }
        const cell = `${Math.floor(player.x / CELL_SIZE_METERS)},${Math.floor(player.z / CELL_SIZE_METERS)}`;
        if (!godMode && cell !== previousCell) { backtracking = visitedCells.has(cell); visitedCells.add(cell); previousCell = cell; }
        if (radioClock.advance(dt, !inPocket && !sanityLost && !cleared && dying === 0 && !entityChasing && !nightmare?.active && escape === undefined)) {
          radioMessages.push(RADIO_MESSAGES[Math.floor(scareRandom() * RADIO_MESSAGES.length)]!);
          if (radioMessages.length > 16) radioMessages.shift();
          audio.cue('radio-static'); notify('无线电收到未知频率信号', 'info');
          writeCurrentSave();
        }
        scareLeft = Math.max(0, scareLeft - dt);
        const eligible = smilerLeft <= 0 && !inPocket && !entityChasing && !nightmare?.active && !hiding && !godMode && !sanityLost && !powered && dying === 0 && !cleared && escape === undefined && !valveWork;
        if (!eligible) scareLeft = 0;
        const scare = scareClock.advance(dt, eligible && scareLeft === 0);
        if (scare) {
          scareType = scare;
          if (scare === 'radio') {
            // Ambient interference is not a received message and cannot bypass the radio clock.
            audio.cue('radio-static');
          } else if (scare === 'footsteps') {
            audio.cue('phantom-step', { x: player.x - Math.cos(yaw) * 4, z: player.z - Math.sin(yaw) * 4 });
          } else if (scare === 'blackout') { scareLeft = 2.2; audio.cue('radio-static'); }
          else if (scare === 'shadow') {
            audio.cue('phantom-step', { x: player.x + Math.cos(yaw)*7, z: player.z + Math.sin(yaw)*7 });
          } else if (scare === 'shift') {
            const dest = anomalyDestination(activeGrid, player, level.props, scareRandom);
            const distant = (e: EntityState | undefined) => !e || Math.hypot(e.x - player.x, e.z - player.z) > 22;
            if (dest && backtracking && distant(entity) && distant(secondEntity)) {
              stalePosition = { x: player.x, z: player.z }; interferenceLeft = 9;
              player.x = dest.x; player.z = dest.z; player.vx = player.vz = player.actualSpeed = speed = 0; player.mode = 'idle';
              currentTarget = null; registry.update(activeGrid, player.x, player.z, yaw, 0); audio.stopFootsteps();
              scareLeft = .6; audio.cue('radio-static'); notify('空间信号失真 · 地图暂时不可信', 'warn');
              const nearbyPortal = pockets.find(p => Math.hypot(p.entry.x - player.x, p.entry.z - player.z) < 15);
              if (nearbyPortal) {
                const nextHidden = `explore-${nearbyPortal.id}-entry`;
                if (hiddenPortal && hiddenPortal !== nextHidden) world.setPropVisible(hiddenPortal, true);
                hiddenPortal = nextHidden; world.setPropVisible(hiddenPortal, false);
              }
            } else { scareLeft = .8; scareType = 'blackout'; audio.cue('radio-static'); }
          }
        }
        world.setScareLight(scareLeft > 0 && (scareType === 'blackout' || scareType === 'shift') ? .15 + .45 * Math.abs(Math.sin(scareLeft * 12)) : 1);
        if (scareLeft <= 0 || scareType !== 'shadow') world.setScareShadow();
        // Independent non-lethal scare: use the exact nightmare artwork in a camera overlay.
        // A successful roll is not consumed until the image is loaded and the moment is safe.
        const scareSafe = canInteractNightmare && scareLeft <= 0 && !entityChasing && !nightmare?.active && escape === undefined && !valveWork;
        if (smilerLeft > 0) smilerLeft = Math.max(0, smilerLeft - dt);
        if (!scareSafe) smilerLeft = 0;
        smilerClock.advance(dt, scareSafe && smilerLeft <= 0, () => {
          if (!randomSmilerImage.complete || randomSmilerImage.naturalWidth === 0) return false;
          smilerLeft = 1; audio.cue('dream', player); return true;
        });
        randomSmiler.hidden = smilerLeft <= 0;
        if (earlyLevel) world.setNightmare();
        world.setSmilerBlackout();
        world.setSubject(undefined);
        world.setMotionBlur(settings.motionBlur);
        world.setCameraShake(settings.cameraShake !== false);
        world.setSecondary(visibleEntity === passOne ? passTwo : passOne);
        world.render(player, yaw, pitch, visibleEntity, dt, 0, hideBlend);
        sanityOverlay.render(sanity, dt, zeroElapsed / SANITY_COUNTDOWN);
        // 被追逐时把环境蜂鸣压到 50%，避免和嘶吼、心跳抢注意力
        const beingChased = !inPocket && (entity?.mode === 'chase' || secondEntity?.mode === 'chase');
        amb.setDucked(beingChased || sanityLost);
        audio.update(dt, {
          speed: speed,
          stress,
          mode: audioThreat?.mode ?? 'dormant',
          sanityLost,
          sanity,
          chaseMix,
          bacteriaChase,
          powered,
          movement: player.mode,
          exhausted: player.exhausted,
          hidden: hiding,
          listener: { x: player.x, y: world.camera.position.y, z: player.z, yaw, pitch },
          lights,
          threat: audioThreat ? {
            kind: audioThreat.kind,
            distance: audioDist,
            x: audioThreat.x, y: 1.22, z: audioThreat.z,
            behind: Math.cos(Math.atan2(audioThreat.z - player.z, audioThreat.x - player.x) - yaw) < 0,
            pan: Math.sin(Math.atan2(audioThreat.z - player.z, audioThreat.x - player.x) - yaw),
            // 隔墙数只用于音频衰减，不需要帧级精度；每 0.15 秒重算一次
            walls: threatWalls,
          } : undefined,
        });

        hudElapsed += frameTime;
        hudFrames += 1;
        if (hudElapsed >= 0.4) {
          fpsSample = hudFrames / hudElapsed;
          frameTimeMs = 1000 / Math.max(1, fpsSample);
          const nextScale = resolution.sample(fpsSample, settings.fpsCap, hudElapsed, settings.adaptiveResolution !== false);
          if (nextScale !== resolutionScale) { resolutionScale = nextScale; world.setResolutionScale(nextScale); updatePerformanceLabel(); }
          hudFps.textContent = `${fpsSample.toFixed(0)} fps`;
          // 没刷新时显示「还有多久会出现」，刷新后显示实体自己的出生保护
          const graceLeft = Math.ceil(encounter.graceLeft);
          const protection = graceLeft > 0 ? graceLeft : Math.ceil(encounter.protectionLeft);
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
      logError('game-loop', error);
      stop(false);
      showError('运行中断', error);
    }
  }

  window.addEventListener('resize', resize, { signal: sig });
  document.addEventListener('visibilitychange', visibilityChanged, { signal: sig });
  canvas.addEventListener('webglcontextlost', contextLost, { signal: sig });
  const wakeAudio = (): void => {
    if (currentScreen !== 'none' || document.hidden) return;
    if (map.id !== 'level-0') amb.startWind(map.style);
    else amb.stopWind();
    void audio.start().catch(() => {});
  };
  window.addEventListener('pointerdown', wakeAudio, { capture: true, signal: sig });
  // 资源就绪后等待最低展示时长，绝不跳过真实加载。
  await Promise.all([warmUpScene(sig, loadingMode, loadingStarted), arrival]);
  if (sig.aborted) return;
  if (!running) return;
  sessionReady = true;
  if (slot && seed !== slot.snapshot.seed && !writeCurrentSave()) notify('新地图种子尚未保存，请检查存储空间', 'warn');
  showScreen('none');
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

  resize();
  last = performance.now();
  if (!document.hidden && !raf) raf = requestAnimationFrame(loop);
}

// ---- 自定义按键布局 ----
// 主布局升到 v3 后，预设里存的旧坐标已经不适用，存储键一起升级
const PRESET_KEY = 'backrooms.layout.presets.v2';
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
    return undefined;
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

type HudPanel = 'bag' | 'map' | 'archive' | 'radio';

function openHudPanel(kind: HudPanel): void {
  const title = document.getElementById('hudPanelTitle')!;
  const body = document.getElementById('hudPanelBody')!;
  const { inventory, player, props, grid, archives } = hudSession;
  if (!grid || !running) return;

  title.textContent = { bag: '背包', map: '附近地图', archive: '调查档案', radio: '无线电' }[kind];
  if (kind === 'bag') {
    // 分格布局：每格一个方块，左上角是序号，中间是物品简写，右下角是数量。
    // 格子按物品类型着色，一眼能分出补给 / 工具 / 任务品。
    const TONE: Record<string, string> = {
      power_cell: 'mission', archive: 'mission', key: 'mission', keycard: 'mission',
      wrench: 'tool', flashlight: 'tool',
      almond_water: 'supply', chocolate: 'supply', battery: 'supply',
    };
    const rows = inventory.slots.map((stack, index) => {
      const active = index === inventory.selected ? ' active' : '';
      const tone = stack ? TONE[stack.id] ?? 'misc' : 'empty';
      const label = stack ? ITEMS[stack.id].short : '空';
      const count = stack ? `<em>×${stack.count}</em>` : '';
      return `<button type="button" data-bag-slot="${index}" class="bag-cell bag-cell--${tone}${active}"
        aria-pressed="${!!active}" aria-label="${stack ? ITEMS[stack.id].name : '空'}">
        <b>${index + 1}</b><span>${label}</span>${count}
      </button>`;
    }).join('');
    const selected = inventory.slots[inventory.selected]?.id;
    const itemAction = selected === 'almond_water'
      ? `<button type="button" class="ui-btn" data-use-water ${hudSession.canUseWater() ? '' : 'disabled'}>喝杏仁水</button>`
      : selected === 'chocolate' ? `<button type="button" class="ui-btn" data-use-chocolate>吃巧克力棒</button>`
      : selected === 'flashlight' ? `<button type="button" class="ui-btn" data-toggle-torch ${hudSession.getTorchCharge() > 0 ? '' : 'disabled'}>手电开关</button>`
      : `<button type="button" class="ui-btn" data-use-battery ${selected === 'battery' && hudSession.getTorchCharge() < 1 ? '' : 'disabled'}>使用电池</button>`;
    // 背包保留完整理智面板；HUD 仅显示紧凑状态
    const sanityValue = Math.max(0, Math.min(1, hudSession.getSanity()));
    const sanityPct = Math.round(sanityValue * 100);
    const brainTone = sanityValue > 0.6 ? 'good' : sanityValue > 0.3 ? 'warn' : 'bad';
    body.innerHTML = `<div class="bag-layout">
      <div class="bag-items">${rows}</div>
      <aside class="bag-brain bag-brain--${brainTone}" aria-label="理智 ${sanityPct}%">
        <div class="bag-brain__cap">理智</div>
        <div class="bag-brain__art" style="--fill:${sanityPct}%">
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <path d="M26 8c-7 0-12 5-12 11 0 2 .5 4 1.5 5.5C12 26 10 29 10 33c0 4 2 7 5 8.5-.5 1.5-.5 3 0 4.5 1.5 4 6 6 10 4.5 1.5 3 5 5 8 4V10c-2-1.5-5-2-7-2z"/>
            <path d="M38 8c7 0 12 5 12 11 0 2-.5 4-1.5 5.5 3.5 1.5 5.5 4.5 5.5 8.5 0 4-2 7-5 8.5.5 1.5.5 3 0 4.5-1.5 4-6 6-10 4.5-1.5 3-5 5-8 4V10c2-1.5 5-2 7-2z"/>
          </svg>
        </div>
        <div class="bag-brain__pct">${sanityPct}%</div>
        <div class="bag-brain__hint">${sanityPct >= 100 ? '清醒' : sanityPct > 60 ? '尚可' : sanityPct > 30 ? '开始恍惚' : '濒临失控'}</div>
      </aside>
    </div><footer class="bag-footer"><span>背包 ${inventory.slots.filter(Boolean).length}/${inventory.slots.length} · 手电 ${Math.round(hudSession.getTorchCharge() * 100)}%</span>${itemAction}${selected && canDiscard(selected) ?
      '<button type="button" class="ui-btn" data-discard-supply>丢弃整格</button>' : ''}</footer>`;
  } else if (kind === 'radio') {
    const seconds = Math.ceil(hudSession.getRadioRemaining?.() ?? 300);
    body.innerHTML = `<p class="ui-row__note">每 5 分钟接收一次；下一次约 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}（危险时延后）。来讯可能是伪造的，切勿盲从。</p>` + (hudSession.radioMessages?.length ? [...hudSession.radioMessages].reverse().map(message => `<article class="archive-entry"><p>${escapeHtml(message)}</p></article>`).join('') : '<p>等待信号……</p>');
  } else if (kind === 'map') {
    const radius = 10;
    const stale = hudSession.mapInterference?.();
    const cellX = Math.floor((stale?.x ?? player.x) / CELL_SIZE_METERS);
    const cellY = Math.floor((stale?.z ?? player.z) / CELL_SIZE_METERS);
    const propCells = new Map<string, string>();
    for (const prop of props) {
      if (prop.kind === 'exit' && prop.id !== hudSession.visibleExit?.()) continue;
      if (hudSession.mapPropVisible && !hudSession.mapPropVisible(prop.id)) continue;
      const key = `${Math.floor(prop.x / CELL_SIZE_METERS)},${Math.floor(prop.z / CELL_SIZE_METERS)}`;
      const priority = (kind: string | undefined) => kind === 'exit' ? 3 : kind === 'mains' ? 2 : kind === 'breaker' ? 1 : 0;
      if (!propCells.has(key) || priority(prop.kind) >= priority(propCells.get(key))) propCells.set(key, prop.kind);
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
    body.innerHTML = `${stale ? '<p class="ui-row__note">信号异常 · 最后一次定位（非实时）</p>' : ''}<p class="ui-row__note">地图种子：${activeSeed ?? "—"}</p><div class="map-grid" role="img" aria-label="玩家周围的 21 × 21 格地图" style="grid-template-columns:repeat(${radius * 2 + 1},1fr)">${cells.join('')}</div><div class="map-legend"><span><i class="objective-breaker"></i>配电箱</span><span><i class="objective-mains"></i>总闸</span><span><i class="objective-exit"></i>出口</span></div>`;
  } else {
    const recovered = props.filter((prop) => prop.kind === 'archive' &&
      (archives.has(`${level.id}:${prop.id}`) || (level.id === 'level-0' && archives.has(prop.id))));
    const notes: Record<string, string> = {
      'archive-1': '走廊里有两个配电箱。指示灯都亮起来以后，再去找总闸。',
      'explore-shelter-note': '营地的补给有限。并不是所有无编号的门后都安全。',
      'explore-sublevel-note': '隔间与原层级不连通。通过来时的门才能返回。',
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
      if (panel === 'bag' || panel === 'map' || panel === 'archive' || panel === 'radio') openHudPanel(panel);
    }
  });

  document.addEventListener('pointerdown', event => {
    if (currentScreen === 'none' && event.target instanceof Element && !event.target.closest('#sideBar, #hudModePanel')) setHudPopovers(null);
  });
  document.getElementById('hudModePanel')?.addEventListener('click', (event) => {
    const mode = (event.target as Element).closest<HTMLButtonElement>('button[data-mode]')?.dataset.mode;
    if (mode === 'full' || mode === 'compact' || mode === 'immersive') applyHudMode(mode);
  });
  document.getElementById('hudPanelBody')?.addEventListener('click', (event) => {
    if (currentScreen !== 'hudPanel') return;
    const target = event.target as Element;
    if (target.closest('[data-toggle-torch]')) {
      if (hudSession.toggleTorch?.()) openHudPanel('bag');
      return;
    }
    if (target.closest('[data-discard-supply]')) {
      if (hudSession.discardSupply?.()) openHudPanel('bag');
      return;
    }
    if (target.closest('[data-use-battery], [data-use-water], [data-use-chocolate]')) {
      const supply = hudSession.useSupply();
      if (supply) {
        openHudPanel('bag');
        notify(supply === 'battery' ? '手电筒已充电' : supply === 'chocolate' ? '体力恢复，获得 12 秒冲刺增益' : '理智恢复 50 点', 'good');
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
    if (currentScreen === 'none') { if (document.body.classList.contains('dv-mode')) exitDV?.(); else setHudPopovers(null); }
    else closeOverlay();
  });
}

// ---- 轻量通知 ----
let noticeTimer = 0;
let noticeHideTimer = 0;

/** 统一的短提示：拾取、任务、保存结果都走它 */
function notify(text: string, tone: 'info' | 'warn' | 'good' = 'info', duration = 1800, centered = false): void {
  const box = document.getElementById('notice');
  if (!box) return;
  box.textContent = text;
  box.dataset.tone = tone;
  box.classList.toggle('notice-center', centered);
  box.classList.remove('hidden');
  requestAnimationFrame(() => box.classList.add('show'));
  window.clearTimeout(noticeTimer);
  window.clearTimeout(noticeHideTimer);
  noticeTimer = window.setTimeout(() => {
    box.classList.remove('show');
    noticeHideTimer = window.setTimeout(() => box.classList.add('hidden'), 200);
  }, duration);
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
  if (id !== 'none') {
    exitDV?.();
    document.querySelector<HTMLCanvasElement>('#sanityOverlay')!.hidden = true;
    resetGameInput?.();
    flyLift = 0;
    setHudPopovers(null);
  }
  for (const screen of ALL_SCREENS) {
    document.getElementById(screen)?.classList.toggle('hidden', screen !== id);
  }
  hud.classList.toggle('hidden', id !== 'none' || !running);
  currentScreen = id;
  if (id === 'menu' && !running) {
    startMenuScene();
    const backdrop = document.getElementById('menuCanvas');
    if (backdrop) menuScene?.resize(backdrop.clientWidth, backdrop.clientHeight);
  }
  document.body.classList.toggle('gameplay-visible', id === 'none' && running);
  if (id === 'saves' || id === 'saveForm') levelIntro?.prime();
  else if (id !== 'loading') levelIntro?.release();
  pauseGameAudio?.(document.hidden || (id !== 'none' && id !== 'cutscene'));
  syncAchievementVisibility();
  if (id === 'settings') renderAchievementProgress();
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
        void switchQuality(settings.quality).catch(error => { logError('quality-switch', error); notify('画质切换失败', 'warn'); }).finally(() => {
          if (currentScreen === 'loading' && running && applyGameQuality === switchQuality) showScreen('none');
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
      return `<button type="button" class="save-item${active}${broken}" data-save="${escapeHtml(slot.id)}">
        <b>${escapeHtml(slot.name)}</b>
        <small>${level?.code ?? 'LEVEL ?'} · ${formatPlayTime(slot.playTime)}${badNote}</small>
      </button>`;
    })
    .join('');

  list.querySelectorAll<HTMLButtonElement>('[data-save]').forEach((button) => {
    button.addEventListener('click', () => {
      selectSave(button.dataset.save ?? null);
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

  const buttons = ['btnEditSave', 'btnDeleteSave', 'btnContinue', 'btnForceLoad'] as const;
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
    const steps = Array.isArray(slot.snapshot.quest?.steps) ? slot.snapshot.quest.steps : [];
    const done = steps.filter((step) => step?.done === true).length;
    const total = slot.snapshot.levelId === 'level-1' ? 3 : 4;
    progress.textContent = `${Math.min(done, total)}/${total}`;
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

  // 地图种子控件与存档绑定，编辑现有档案时禁止更改。
  const seedInput = document.getElementById('saveSeed') as HTMLInputElement | null;
  if (seedInput) {
    seedInput.value = String(slot?.snapshot.seed ?? randomSeed());
    seedInput.disabled = !!slot;
  }
  const randomSeedBtn = document.getElementById('btnRandomSeed') as HTMLButtonElement | null;
  if (randomSeedBtn) randomSeedBtn.disabled = !!slot;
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
  const canvas = document.getElementById('menuCanvas') as HTMLElement | null;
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
    if (!menuScene) { menuRaf = 0; return; }
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    try { if (dt > 0 && !document.hidden && currentScreen === 'menu') menuScene.render(dt); }
    catch (error) { logError('menu-render', error); stopMenuScene(); return; }
    menuRaf = requestAnimationFrame(loop);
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
    // menu-long.ogg 是 21.8 分钟的连续版本（内部接缝逐个交叉淡化、首尾也做过淡化），
    // 用原生 loop 单实例即可无缝，循环间隔约 22 分钟，几乎不会被听到。
    music = createMusic('music/menu-long.ogg', settings.musicVolume * settings.volume, 0, true);
  }
  return music;
}

/** 菜单与关卡 BGM 共用独占播放权，任何时刻只允许一个音乐播放器发声。 */
function playMenuMusic(): void {
  stopLevelMusic();
  const player = ensureMusic();
  player.setActive(true);
  player.play();
}

function prepareLevelZeroMusic(): void {
  // 先硬停止菜单曲，再启动 Level 0；不依赖淡出时序，避免两首 BGM 重叠。
  music?.setActive(false);
  music?.rewind();
  if (!levelMusic) {
    levelMusic = createMusic('music/level0-loop.ogg', settings.musicVolume * settings.volume, 0, true);
  }
  levelMusic.setActive(true);
  levelMusic.setVolume(settings.musicVolume * settings.volume);
}

function stopLevelMusic(): void {
  // halt 只暂停，不改 active。留着 active=true 的话，
  // 任何地方补一句 levelMusic.play() 就会和菜单曲叠在一起。
  levelMusic?.setActive(false);
  levelMusic?.rewind();
}

function ensureSfx(): Sfx {
  if (!sfx) sfx = createSfx(settings.volume);
  return sfx;
}

function ensureAmbient(): Ambient {
  if (!ambient) ambient = createAmbient(settings.volume * (settings.environmentVolume ?? 1));
  return ambient;
}

/** 给菜单和设置里的可点元素挂上点击/悬停音效 */
function bindSaveScreens(): void {
  document.getElementById('btnRandomSeed')?.addEventListener('click', () => {
    const field = document.getElementById('saveSeed') as HTMLInputElement | null;
    if (field) field.value = String(randomSeed());
  });
  // 统一的「返回 / 取消 / ✕」
  document.querySelectorAll('[data-overlay-close]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeOverlay();
    });
  });

  // 新建
  document.getElementById('btnNewSave')?.addEventListener('click', () => {
    openSaveForm(null);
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

  // 两种入口共用同一存档校验与会话启动流程。
  const loadSelected = (mode: LoadingMode): void => {
    if (!selectedSaveId || running) return;
    const slot = getSave(selectedSaveId);
    if (!slot) {
      askConfirm('这份档案已损坏，无法读取。', () => showScreen('saves'));
      return;
    }
    void begin(slot, false, mode);
  };
  document.getElementById('btnContinue')?.addEventListener('click', () => loadSelected('normal'));
  document.getElementById('btnForceLoad')?.addEventListener('click', () => loadSelected('forced'));

  // 表单
  document.getElementById('btnSaveFormCancel')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeOverlay();
  });

  document.getElementById('btnSaveFormOk')?.addEventListener('click', () => {
    if (running || starting || currentScreen !== 'saveForm') return;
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

    // 旧 HTML 缺失时保留随机种子兜底；正常版必须包含输入框（CI 校验）。
    const seedField = document.getElementById('saveSeed') as HTMLInputElement | null;
    const seed = parseSeed(seedField ? seedField.value : String(randomSeed()));
    if (seed === undefined) { if (hint) hint.textContent = '请输入 0–4294967295 之间的整数种子'; return; }
    const slot = createSave({
      name,
      note,
      seed,
      levelId: pendingLevelId,
      snapshot: {
        seed,
        levelId: pendingLevelId,
        ...(levelInfo.style === 'lobby' ? { mapSize: { w: MAP_W, h: MAP_H } } : {}),
        sanity: 1,
        player: { x: 0, z: 0, yaw: 0, pitch: 0 },
        inventory: createInventory(),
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
    void begin(slot, false, 'normal', true);
  });

  // 确认框
  document.getElementById('btnConfirmCancel')?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    confirmAction = null;
    closeOverlay();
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
    if (!target.closest('#btnInteract, #levelIntro') && target.closest('button, [data-action], [data-quality]')) {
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
    `地图种子  ${activeSeed ?? "—"}\n—— 实体状态日志 ——\n${entityLogText()}\n—— 最近错误 ——\n${formatErrors(5)}`;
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
  // 难度按钮（模块级同步，设置面板打开时刷新）
  const currentDiff = settings.difficulty ?? 'standard';
  document.querySelectorAll<HTMLElement>('#diffSegment [data-diff]').forEach((button) => {
    button.classList.toggle('active', button.dataset.diff === currentDiff);
  });
  const diffNote = document.getElementById('diffNote');
  if (diffNote) diffNote.textContent = DIFFICULTIES[currentDiff].note;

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

  const blurSelect = document.getElementById('motionBlur') as HTMLSelectElement | null;
  if (blurSelect) blurSelect.value = String(settings.motionBlur);
  const shakeToggle = document.getElementById('cameraShake') as HTMLInputElement | null;
  if (shakeToggle) shakeToggle.checked = settings.cameraShake !== false;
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
  // 这些控件在新版面板里可能不存在；缺了就跳过，
  // 之前直接访问 .value / .checked 会抛 TypeError，把 bindSettings 整个中断，
  // 连带后面的分类切换都绑不上。
  for (const key of ['stepVolume', 'entityVolume', 'environmentVolume'] as const) {
    const input = document.getElementById(key) as HTMLInputElement | null;
    if (!input) continue;
    const value = Math.round((settings[key] ?? 1) * 100);
    input.value = String(value);
    const label = document.getElementById(`${key}Value`);
    if (label) label.textContent = `${value}%`;
  }
  const adaptive = document.getElementById('adaptiveResolution') as HTMLInputElement | null;
  if (adaptive) adaptive.checked = settings.adaptiveResolution !== false;
  const vibration = document.getElementById('vibration') as HTMLInputElement | null;
  if (vibration) vibration.checked = settings.vibration !== false;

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

  for (const key of ['stepVolume', 'entityVolume', 'environmentVolume'] as const) {
    // 这三个输入框在 HTML 里可能不存在（不同版本的面板会增减控件）。
    // 之前直接 input.addEventListener，元素缺失时抛 TypeError，把后面所有
    // 绑定（包括下面的分类切换）全部中断 —— 表现就是设置里的 tab 点不动。
    const input = document.getElementById(key) as HTMLInputElement | null;
    if (!input) continue;
    input.addEventListener('input', () => { settings[key] = boundedSetting(Number(input.value) / 100, 1, 0, 1); updateGameMix?.(); syncSettingsUi(); markSettingsChanged(); });
  }
  for (const key of ['adaptiveResolution', 'vibration'] as const) {
    const input = document.getElementById(key) as HTMLInputElement | null;
    if (!input) continue;
    input.addEventListener('change', () => { settings[key] = input.checked; if (key === 'vibration' && !input.checked) { try { navigator.vibrate?.(0); } catch { /* unsupported */ } } markSettingsChanged(); });
  }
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
  });

  syncSettingsUi();

  // 画质
  document.getElementById('shadowGroup')?.addEventListener('click', (event) => {
    const value = (event.target as Element | null)?.closest<HTMLElement>('[data-shadow]')?.dataset.shadow;
    if (value !== 'auto' && value !== 'low' && value !== 'medium' && value !== 'high') return;
    settings.shadows = value;
    syncSettingsUi();
    markSettingsChanged();
  });
  document.getElementById('qualityGroup')?.addEventListener('click', (event) => {
    const value = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-quality]')?.dataset.quality;
    if (value !== 'low' && value !== 'medium' && value !== 'high') return;
    settings.quality = value;
    syncSettingsUi();
    markSettingsChanged();
  });

  document.getElementById('cameraShake')?.addEventListener('change', event => { settings.cameraShake = (event.target as HTMLInputElement).checked; markSettingsChanged(); });
  document.getElementById('motionBlur')?.addEventListener('change', (event) => {
    settings.motionBlur = boundedSetting(Number((event.target as HTMLSelectElement).value), settings.motionBlur, 0, 1);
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
    const fps = Number(button?.dataset.fps);
    if (!FPS_CAPS.includes(fps)) return;
    settings.fpsCap = fps;
    syncSettingsUi();
    markSettingsChanged();
  });

  // 滑块
  sensitivity?.addEventListener('input', () => {
    settings.sensitivity = boundedSetting(Number(sensitivity.value), settings.sensitivity, 30, 200);
    updateGameSensitivity?.(settings.sensitivity / 100);
    syncSettingsUi();
    markSettingsChanged();
  });

  volumeInput?.addEventListener('input', () => {
    settings.volume = boundedSetting(Number(volumeInput.value) / 100, settings.volume, 0, 1);
    updateGameVolume?.(settings.volume);
    music?.setVolume(settings.musicVolume * settings.volume);
    levelMusic?.setVolume(settings.musicVolume * settings.volume);
    sfx?.setVolume(settings.volume);
    ambient?.setVolume(settings.volume * (settings.environmentVolume ?? 1));
    syncSettingsUi();
    markSettingsChanged();
  });

  musicInput?.addEventListener('input', () => {
    settings.musicVolume = boundedSetting(Number(musicInput.value) / 100, settings.musicVolume, 0, 1);
    music?.setVolume(settings.musicVolume * settings.volume);
    levelMusic?.setVolume(settings.musicVolume * settings.volume);
    syncSettingsUi();
    markSettingsChanged();
  });

  // ---- 难度（点击处理；界面同步在 syncSettingsUi 里）----
  document.querySelectorAll<HTMLElement>('#diffSegment [data-diff]').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.dataset.diff;
      if (id !== 'calm' && id !== 'standard' && id !== 'nightmare') return;
      settings.difficulty = id;
      syncSettingsUi();
      markSettingsChanged();
      ensureSfx().play('toggle');
    });
  });

  // 开发者开关
  document.getElementById('btnDebugToggle')?.addEventListener('click', () => {
    debugMode = !debugMode;
    applyDebugUi();
    syncSettingsUi();
    markSettingsChanged();
    ensureSfx().play('toggle');
  });

  // ---- 指令码 / 上帝模式 ----
  function syncGodUi(): void {
    const unlocked = settings.godUnlocked === true;
    const toggle = document.getElementById('btnGodMode');
    const text = document.getElementById('godModeText');
    const hint = document.getElementById('devCodeHint');
    // 没解锁时整块面板都不出现，界面上看不出有这功能
    document.getElementById('godPanel')?.classList.toggle('hidden', !unlocked);
    toggle?.classList.toggle('on', godMode);
    toggle?.setAttribute('aria-pressed', String(godMode));
    if (text) text.textContent = godMode ? '开启' : '关闭';
    if (hint) hint.textContent = unlocked ? '指令码已生效。' : '输入指令码后回车或点执行。';
    syncFlyUi();
  }

  function runDevCode(raw: string): void {
    const code = raw.trim().toLowerCase();
    const hint = document.getElementById('devCodeHint');
    if (!code) return;
    if (code === GOD_MODE_CODE) {
      settings.godUnlocked = true;
      godMode = true;
      settings.godMode = true;
      // 这里不能走 persistSettings：它会关掉设置面板，
      // 用户就看不到刚解锁出来的上帝模式面板和提示了。
      markSettingsChanged();
      syncGodUi();
      if (hint) hint.textContent = '指令码正确，上帝模式已开启。';
      ensureSfx().play('toggle');
      return;
    }
    if (hint) hint.textContent = '指令码无效。';
  }

  document.getElementById('btnDevCodeSubmit')?.addEventListener('click', () => {
    const input = document.getElementById('devCodeInput') as HTMLInputElement | null;
    runDevCode(input?.value ?? '');
    if (input) input.value = '';
  });
  document.getElementById('devCodeInput')?.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    if (key !== 'Enter') return;
    event.preventDefault();
    const input = event.currentTarget as HTMLInputElement;
    runDevCode(input.value);
    input.value = '';
    input.blur();
  });

  // ---- 上升键：按住持续升高，松开立即悬停（不保留惯性）----
  // 下降由蹲下键兼任（见 crouchButton 的 pointer 处理），不再单独占一个按钮。
  function bindHoldButton(el: HTMLElement | null, begin: () => void, end: () => void): void {
    if (!el) return;
    const start = (event: Event) => { event.preventDefault(); begin(); };
    el.addEventListener('pointerdown', start);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', end);
  }

  const flyUpButton = document.getElementById('btnFlyUp');
  bindHoldButton(flyUpButton,
    () => {
      if (!godMode) return;
      flyLift = 1;
      flyUpButton?.classList.add('on');
    },
    () => {
      if (flyLift === 1) flyLift = 0;
      flyUpButton?.classList.remove('on');
    });

  /** 上升键只在上帝模式开启时出现；蹲下键切成下行形态 */
  function syncFlyUi(): void {
    // 开启上帝模式时如果正躲在洞里，先退出来：躲藏期间 stepPlayer 不执行，
    // 留着会让飞行完全失效（按上升键没反应）。
    if (godMode) exitHidingForFlight?.();
    flyUpButton?.classList.toggle('hidden', !godMode);
    const crouch = document.getElementById('btnCrouch');
    crouch?.classList.toggle('is-descend', godMode);
    if (!godMode) {
      flyLift = 0;
      flyUpButton?.classList.remove('on');
      crouch?.classList.remove('on');
    }
    refreshCrouchUi?.();
  }

  // 退出：关掉上帝模式、清掉指令码与解锁状态，回到「从未输入过」的默认状态
  document.getElementById('btnGodExit')?.addEventListener('click', () => {
    godMode = false;
    flyLift = 0;
    settings.godMode = false;
    settings.godUnlocked = false;
    const input = document.getElementById('devCodeInput') as HTMLInputElement | null;
    if (input) input.value = '';
    markSettingsChanged();
    syncGodUi();
  });

  document.getElementById('btnGodMode')?.addEventListener('click', () => {
    if (settings.godUnlocked !== true) return;
    godMode = !godMode;
    settings.godMode = godMode;
    markSettingsChanged();
    syncGodUi();
    ensureSfx().play('toggle');
  });

  syncGodUi();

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
    settings.stepVolume = settings.entityVolume = settings.environmentVolume = 1;
    settings.adaptiveResolution = settings.vibration = true;
    updateGameMix?.();
    settings.fpsCap = 120;
    settings.sharpness = 'soft';
    settings.soundDirection = false;
    // 这两项之前漏了：点「恢复默认」后难度和动态模糊还停在玩家改过的值
    settings.difficulty = 'standard';
    settings.motionBlur = 0.35;
    settings.cameraShake = true;
    applyGameSharpness?.(settings.sharpness);
    debugMode = false;
    updateGameSensitivity?.(settings.sensitivity / 100);
    updateGameVolume?.(settings.volume);
    sfx?.setVolume(settings.volume);
    ambient?.setVolume(settings.volume * (settings.environmentVolume ?? 1));
    music?.setVolume(settings.musicVolume * settings.volume);
    levelMusic?.setVolume(settings.musicVolume * settings.volume);
    syncSettingsUi();
    applyDebugUi();
    persistSettings();
  });
}

function quitToMenu(): void {
  if (!exitCurrent?.()) return;
  showMenuScreen('THE BACKROOMS', '继续游戏', '选择探索档案继续。');
  startMenuScene();
  playMenuMusic();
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
        // 理智现在每次进关都从满值开始，这里只需要把血量与倒计时重置
        const retry = slot ? { ...slot, snapshot: { ...slot.snapshot,
          operation: slot.snapshot.operation ? { ...slot.snapshot.operation, health: 1, zeroElapsed: 0,
            escape: slot.snapshot.operation.escape === undefined ? undefined : DIFFICULTIES[settings.difficulty ?? 'standard'].escapeSeconds } : undefined } } : null;
        void begin(retry, true);
      } else {
        deathSaveId = null;
        showMenuScreen('THE BACKROOMS', '继续游戏', '选择探索档案继续。');
        startMenuScene();
        playMenuMusic();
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
      // 通关后的「再玩一次」：直接整页重载，回到干净的初始状态
      if (target.dataset.again === '1') {
        delete target.dataset.again;
        location.reload();
        return;
      }
      // 平时进入探索档案中心，不再直接进 Level 0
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
      items[index <= 0 ? items.length - 1 : index - 1]!.focus();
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
document.addEventListener('visibilitychange', syncAchievementVisibility);

try {
  const initSteps: Array<[string, () => void]> = [
    ['地图预览', bootstrap], ['主菜单', bindMenu], ['设置', bindSettings],
    ['档案', bindSaveScreens], ['布局', bindLayoutEditorControls], ['HUD', bindHudControls],
    ['任务展开', bindQuestDisclosure], ['菜单背景', startMenuScene], ['界面音效', bindUiSounds],
  ];
  for (const [name, init] of initSteps) {
    try { init(); } catch (error) { logError(`初始化-${name}`, error); }
  }

  // 冷启动首帧尺寸可能不准：校正菜单画布
  [0, 80, 300, 800].forEach((delay) => {
    window.setTimeout(() => {
      const c = document.getElementById('menuCanvas') as HTMLElement | null;
      if (c && currentScreen === 'menu') menuScene?.resize(c.clientWidth, c.clientHeight);
    }, delay);
  });
  const resizeMenu = (): void => {
    const c = document.getElementById('menuCanvas');
    if (c && currentScreen === 'menu') menuScene?.resize(c.clientWidth, c.clientHeight);
  };
  window.visualViewport?.addEventListener('resize', resizeMenu);
  window.addEventListener('resize', resizeMenu);
  new ResizeObserver(() => {
    if (currentScreen === 'none') applyGameLayout();
  }).observe(hud);
  applyHudMode(hudMode);
  // 「退回主菜单」现在只在设置面板底部，HUD 上不再占键位。
  document.getElementById('btnToMenu')?.addEventListener('click', () => {
    if (running && currentScreen === 'settings') askConfirm('返回主菜单？', quitToMenu, 'settings');
    else closeOverlay();
  });
  // 主题音乐不在这里起 —— 等启动视频播完再放
  playStartupThenMenu();
} catch (error) {
  showError('地图生成失败', error);
  // 初始化失败也要把启动覆盖层收掉，否则它盖在最上面，用户点不动任何东西
  playStartupThenMenu();
}

/** 启动提示使用内嵌原画面，不依赖视频解码、网络或 WebView 播放策略。 */
function playStartupThenMenu(): void {
  playStartup(document.getElementById('startup'), () => {
    document.dispatchEvent(new Event('backrooms:boot-ready'));
    syncAchievementVisibility();
    if (!running) { try { playMenuMusic(); } catch (error) { logError('startup-music', error); } }
  });
}
