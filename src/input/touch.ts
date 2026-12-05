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
  dispose(): void;
}

const BASE_SENSITIVITY = 0.0048; // 弧度 / 像素
const STICK_TRAVEL = 44; // 手柄可移动半径（px）

export interface InputOptions {
  /** 1.0 = 默认灵敏度 */
  sensitivity?: number;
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
 * - 左下角可视摇杆：上下推前后、左右推横移；推到底自动跑
 * - 右半屏拖动：转头（向右拖 = 向右看）
 * - 键盘：WASD / 方向键，Shift 冲刺
 */
export function createInput(canvas: HTMLCanvasElement, options: InputOptions = {}): InputSource {
  const lookSensitivity = BASE_SENSITIVITY * (options.sensitivity ?? 1);
  const stick = document.getElementById('stick');
  const knob = document.getElementById('stickKnob');

  const state: MutableInput = { forward: 0, strafe: 0, yaw: 0, sprint: false, crouch: false };

  let stickId: number | null = null;
  let stickCenterX = 0;
  let stickCenterY = 0;
  let stickForward = 0;
  let stickStrafe = 0;

  let lookId: number | null = null;
  let lookLastX = 0;
  let lookLastY = 0;
  let yawDelta = 0;
  let pitchDelta = 0;

  const keys = new Set<string>();

  function syncFromStick(): void {
    const magnitude = Math.hypot(stickStrafe, stickForward);
    state.strafe = stickStrafe;
    state.forward = stickForward;
    state.sprint = magnitude > 0.88;
  }

  function syncFromKeys(): void {
    let forward = 0;
    let strafe = 0;
    let sprint = false;

    if (keys.has('KeyW') || keys.has('ArrowUp')) forward = 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) forward = -1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) strafe = -1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) strafe = 1;
    if (keys.has('ShiftLeft') || keys.has('ShiftRight')) sprint = true;

    if (forward !== 0 || strafe !== 0) {
      state.forward = forward;
      state.strafe = strafe;
      state.sprint = sprint;
    } else if (stickId === null) {
      state.forward = 0;
      state.strafe = 0;
      state.sprint = false;
    }
  }

  function setKnob(dx: number, dy: number): void {
    if (knob) knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
  }

  // ---- 摇杆 ----
  const onStickDown = (event: PointerEvent): void => {
    event.preventDefault();
    if (stickId !== null || !stick) return;
    stickId = event.pointerId;
    const rect = stick.getBoundingClientRect();
    stickCenterX = rect.left + rect.width / 2;
    stickCenterY = rect.top + rect.height / 2;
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
    if (distance > STICK_TRAVEL) {
      dx = (dx / distance) * STICK_TRAVEL;
      dy = (dy / distance) * STICK_TRAVEL;
    }
    setKnob(dx, dy);
    stickStrafe = dx / STICK_TRAVEL;
    // 按你的要求翻转：向下推 = 前进，向上推 = 后退
    stickForward = dy / STICK_TRAVEL;
    syncFromStick();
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
    syncFromStick();
  };

  // ---- 右侧拖动转头 ----
  const onCanvasDown = (event: PointerEvent): void => {
    if (event.clientX < canvas.clientWidth * 0.38) return;
    if (lookId !== null) return;
    lookId = event.pointerId;
    lookLastX = event.clientX;
    lookLastY = event.clientY;
    canvas.setPointerCapture?.(event.pointerId);
  };

  const onCanvasMove = (event: PointerEvent): void => {
    if (event.pointerId !== lookId) return;
    const dx = event.clientX - lookLastX;
    const dy = event.clientY - lookLastY;
    lookLastX = event.clientX;
    lookLastY = event.clientY;
    // 向右拖 = 向右转；向下拖 = 低头
    yawDelta += dx * lookSensitivity;
    pitchDelta += dy * lookSensitivity;
  };

  const onCanvasUp = (event: PointerEvent): void => {
    if (event.pointerId === lookId) lookId = null;
  };

  // ---- 键盘 ----
  const onKeyDown = (event: KeyboardEvent): void => {
    keys.add(event.code);
    syncFromKeys();
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    keys.delete(event.code);
    syncFromKeys();
  };

  const preventDefault = (event: Event): void => event.preventDefault();

  if (stick) {
    stick.addEventListener('pointerdown', onStickDown);
    stick.addEventListener('contextmenu', preventDefault);
  }
  canvas.addEventListener('pointerdown', onCanvasDown);
  canvas.addEventListener('pointermove', onCanvasMove);
  canvas.addEventListener('pointerup', onCanvasUp);
  canvas.addEventListener('pointercancel', onCanvasUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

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
    dispose() {
      if (stick) {
        stick.removeEventListener('pointerdown', onStickDown);
        stick.removeEventListener('contextmenu', preventDefault);
        stick.onpointermove = null;
        stick.onpointerup = null;
        stick.onpointercancel = null;
      }
      canvas.removeEventListener('pointerdown', onCanvasDown);
      canvas.removeEventListener('pointermove', onCanvasMove);
      canvas.removeEventListener('pointerup', onCanvasUp);
      canvas.removeEventListener('pointercancel', onCanvasUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
  };
}
