import type { PlayerInput } from '../logic/player';

export interface LookDelta {
  yaw: number;
  pitch: number;
}

export interface InputSource {
  /** 读取一帧的输入；视角由 takeLook 单独取 */
  readonly state: PlayerInput;
  /** 消费拖动产生的视角增量（弧度），调用方取走后清零 */
  takeLook(): LookDelta;
  reset(): void;
  setSensitivity(value: number): void;
  dispose(): void;
}

const BASE_SENSITIVITY = 0.0048; // 弧度 / 像素
const STICK_TRAVEL = 44; // 手柄可移动半径（px）

export interface InputOptions {
  /** 1.0 = 默认灵敏度 */
  sensitivity?: number;
  enabled?: () => boolean;
  defaultSprint?: boolean;
  /** Invisible left-side joystick for HUD-free camera view. */
  immersive?: () => boolean;
}

interface MutableInput {
  forward: number;
  strafe: number;
  yaw: number;
  sprint: boolean;
  crouch: boolean;
}

/**
 * 操作方案（横屏）：
 * - 左下角可视摇杆控制方向与速度；奔跑键点按切换
 * - 右半屏拖动：转头（向右拖 = 向右看）
 * - 键盘：WASD / 方向键，Shift 冲刺
 */
export function createInput(canvas: HTMLCanvasElement, options: InputOptions = {}): InputSource {
  let lookSensitivity = BASE_SENSITIVITY * (options.sensitivity ?? 1);
  const stick = document.getElementById('stick');
  const knob = document.getElementById('stickKnob');
  const runButton = document.getElementById('btnRun');

  const state: MutableInput = { forward: 0, strafe: 0, yaw: 0, sprint: false, crouch: false };

  let stickId: number | null = null;
  let stickCenterX = 0;
  let stickCenterY = 0;
  let stickScale = 1;
  let stickTravel = STICK_TRAVEL;
  let stickForward = 0;
  let stickStrafe = 0;

  let moveId: number | null = null;
  let moveOriginX = 0, moveOriginY = 0;
  let lookId: number | null = null;
  let sprintToggled = options.defaultSprint === true;
  let sprintPointer: number | null = null;
  let lookLastX = 0;
  let lookLastY = 0;
  let yawDelta = 0;
  let pitchDelta = 0;

  const keys = new Set<string>();

  function syncInput(): void {
    const forward = Number(keys.has('KeyW') || keys.has('ArrowUp'))
      - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    const strafe = Number(keys.has('KeyD') || keys.has('ArrowRight'))
      - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    const keyboardMoving = forward !== 0 || strafe !== 0;
    state.forward = keyboardMoving ? forward : stickForward;
    state.strafe = keyboardMoving ? strafe : stickStrafe;
    state.sprint = sprintToggled || keys.has('ShiftLeft') || keys.has('ShiftRight');
    state.crouch = keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight');
    runButton?.classList.toggle('on', state.sprint);
    runButton?.setAttribute('aria-pressed', String(state.sprint));
  }

  function toggleSprint(): void {
    if (options.enabled?.() === false) return;
    sprintToggled = !sprintToggled;
    syncInput();
  }

  const onSprintDown = (event: PointerEvent): void => {
    if (!runButton || event.button !== 0 || sprintPointer !== null || options.enabled?.() === false) return;
    sprintPointer = event.pointerId;
    runButton.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const onSprintEnd = (event: PointerEvent): void => {
    if (event.pointerId !== sprintPointer) return;
    sprintPointer = null;
    if (event.type !== 'pointerup' || !runButton) return;
    const bounds = runButton.getBoundingClientRect();
    if (event.clientX >= bounds.left && event.clientX <= bounds.right &&
        event.clientY >= bounds.top && event.clientY <= bounds.bottom) toggleSprint();
  };
  const onSprintClick = (event: MouseEvent): void => {
    if (event.detail === 0 && !(event as PointerEvent).pointerType && !(event as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents) toggleSprint(); // Keyboard and assistive activation.
  };

  function setKnob(dx: number, dy: number): void {
    if (knob) knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
  }

  // ---- 摇杆 ----
  const onStickDown = (event: PointerEvent): void => {
    if (event.button !== 0 || stickId !== null || !stick || options.enabled?.() === false) return;
    event.preventDefault();
    stickId = event.pointerId;
    const rect = stick.getBoundingClientRect();
    stickCenterX = rect.left + rect.width / 2;
    stickCenterY = rect.top + rect.height / 2;
    stickScale = rect.width / (stick.offsetWidth || 1) || 1;
    stickTravel = rect.width * 0.32 || STICK_TRAVEL;
    stick.onpointermove = onStickMove;
    stick.onpointerup = onStickUp;
    stick.onpointercancel = onStickUp;
    stick.setPointerCapture(event.pointerId);
    onStickMove(event);
  };

  const onStickMove = (event: PointerEvent): void => {
    if (event.pointerId !== stickId) return;
    event.preventDefault();
    let dx = event.clientX - stickCenterX;
    let dy = event.clientY - stickCenterY;
    const distance = Math.hypot(dx, dy);
    if (distance > stickTravel) {
      dx = (dx / distance) * stickTravel;
      dy = (dy / distance) * stickTravel;
    }
    setKnob(dx / stickScale, dy / stickScale);
    stickStrafe = dx / stickTravel;
    stickForward = -dy / stickTravel; // 向上推 = 前进
    syncInput();
  };

  const onStickUp = (event: PointerEvent): void => {
    if (event.pointerId !== stickId || !stick) return;
    stickId = null;
    stickStrafe = 0;
    stickForward = 0;
    setKnob(0, 0);
    stick.onpointermove = null;
    stick.onpointerup = null;
    stick.onpointercancel = null;
    syncInput();
  };

  // ---- 右侧拖动转头 ----
  const onCanvasDown = (event: PointerEvent): void => {
    if (options.enabled?.() === false || event.button !== 0) return;
    if (options.immersive?.() && event.clientX < canvas.clientWidth * .48) {
      if (moveId !== null) return;
      moveId = event.pointerId; moveOriginX = event.clientX; moveOriginY = event.clientY;
      canvas.setPointerCapture(event.pointerId); event.preventDefault(); return;
    }
    if (event.clientX < canvas.clientWidth * (options.immersive?.() ? .48 : .38) || lookId !== null) return;
    lookId = event.pointerId;
    lookLastX = event.clientX;
    lookLastY = event.clientY;
    canvas.setPointerCapture?.(event.pointerId);
  };

  const onCanvasMove = (event: PointerEvent): void => {
    if (event.pointerId === moveId) {
      const dx = event.clientX - moveOriginX, dy = event.clientY - moveOriginY;
      const travel = Math.max(36, canvas.clientHeight * .13);
      const scale = Math.max(travel, Math.hypot(dx, dy));
      stickStrafe = dx / scale; stickForward = -dy / scale; syncInput(); return;
    }
    if (event.pointerId !== lookId) return;
    const dx = event.clientX - lookLastX;
    const dy = event.clientY - lookLastY;
    lookLastX = event.clientX;
    lookLastY = event.clientY;
    // 向右拖 = 向右转；向上拖 = 抬头（已反向）
    yawDelta += dx * lookSensitivity;
    pitchDelta -= dy * lookSensitivity;
  };

  const onCanvasUp = (event: PointerEvent): void => {
    if (event.pointerId === moveId) { moveId = null; stickStrafe = stickForward = 0; syncInput(); }
    if (event.pointerId === lookId) lookId = null;
  };

  // ---- 键盘 ----
  const onKeyDown = (event: KeyboardEvent): void => {
    if (options.enabled?.() === false) return;
    keys.add(event.code);
    syncInput();
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    keys.delete(event.code);
    syncInput();
  };

  function reset(): void {
    const oldStick = stickId;
    const oldLook = lookId;
    const oldMove = moveId; moveId = null;
    const oldSprint = sprintPointer;
    stickId = null;
    lookId = null;
    sprintPointer = null;
    if (oldSprint !== null && runButton?.hasPointerCapture(oldSprint)) runButton.releasePointerCapture(oldSprint);
    if (oldStick !== null && stick?.hasPointerCapture(oldStick)) stick.releasePointerCapture(oldStick);
    if (oldMove !== null && canvas.hasPointerCapture(oldMove)) canvas.releasePointerCapture(oldMove);
    if (oldLook !== null && canvas.hasPointerCapture(oldLook)) canvas.releasePointerCapture(oldLook);
    if (stick) {
      stick.onpointermove = null;
      stick.onpointerup = null;
      stick.onpointercancel = null;
    }
    stickStrafe = 0;
    stickForward = 0;
    yawDelta = 0;
    pitchDelta = 0;
    keys.clear();
    setKnob(0, 0);
    syncInput();
  }

  const preventDefault = (event: Event): void => event.preventDefault();

  if (stick) {
    stick.addEventListener('pointerdown', onStickDown);
    stick.addEventListener('contextmenu', preventDefault);
    stick.addEventListener('lostpointercapture', onStickUp);
  }
  runButton?.addEventListener('pointerdown', onSprintDown);
  runButton?.addEventListener('pointerup', onSprintEnd);
  runButton?.addEventListener('pointercancel', onSprintEnd);
  runButton?.addEventListener('lostpointercapture', onSprintEnd);
  runButton?.addEventListener('click', onSprintClick);
  runButton?.addEventListener('contextmenu', preventDefault);
  canvas.addEventListener('pointerdown', onCanvasDown);
  canvas.addEventListener('pointermove', onCanvasMove);
  canvas.addEventListener('pointerup', onCanvasUp);
  canvas.addEventListener('pointercancel', onCanvasUp);
  canvas.addEventListener('lostpointercapture', onCanvasUp);
  window.addEventListener('blur', reset);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  syncInput();
  return {
    get state() {
      return state;
    },
    takeLook() {
      const value = { yaw: yawDelta, pitch: pitchDelta };
      yawDelta = 0;
      pitchDelta = 0;
      return value;
    },
    reset,
    setSensitivity(value) { lookSensitivity = BASE_SENSITIVITY * value; },
    dispose() {
      sprintToggled = false;
      reset();
      if (stick) {
        stick.removeEventListener('pointerdown', onStickDown);
        stick.removeEventListener('contextmenu', preventDefault);
        stick.removeEventListener('lostpointercapture', onStickUp);
        stick.onpointermove = null;
        stick.onpointerup = null;
        stick.onpointercancel = null;
      }
      runButton?.removeEventListener('pointerdown', onSprintDown);
      runButton?.removeEventListener('pointerup', onSprintEnd);
      runButton?.removeEventListener('pointercancel', onSprintEnd);
      runButton?.removeEventListener('lostpointercapture', onSprintEnd);
      runButton?.removeEventListener('click', onSprintClick);
      runButton?.removeEventListener('contextmenu', preventDefault);
      canvas.removeEventListener('pointerdown', onCanvasDown);
      canvas.removeEventListener('pointermove', onCanvasMove);
      canvas.removeEventListener('pointerup', onCanvasUp);
      canvas.removeEventListener('pointercancel', onCanvasUp);
      canvas.removeEventListener('lostpointercapture', onCanvasUp);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
  };
}
