import type { PlayerInput } from '../logic/player';

export interface InputSource {
  /** 读取一帧的输入；yaw 会随触摸/鼠标拖动累加 */
  readonly state: PlayerInput;
  /** 消费拖动产生的 yaw 增量（弧度），调用方取走后清零 */
  takeYaw(): number;
  dispose(): void;
}

const STICK_RADIUS = 62; // 手指移动这么多像素算满推
const LOOK_SENSITIVITY = 0.0042; // 弧度 / 像素
const SPRINT_THRESHOLD = 0.92;

/**
 * 手机操作方案：
 * - 屏幕左半边按住拖动 = 虚拟摇杆（上下前后、左右横移，推到底自动跑）
 * - 屏幕右半边拖动 = 转头
 * - 桌面调试：WASD / 方向键移动，Shift 冲刺，按住鼠标拖动转头
 */
export function createInput(target: HTMLElement): InputSource {
  interface MutableInput {
    forward: number;
    strafe: number;
    yaw: number;
    sprint: boolean;
    lastStickForward: number;
    lastStickStrafe: number;
  }

  const state: MutableInput = {
    forward: 0,
    strafe: 0,
    yaw: 0,
    sprint: false,
    lastStickForward: 0,
    lastStickStrafe: 0,
  };

  let stickId: number | null = null;
  let stickOriginX = 0;
  let stickOriginY = 0;
  let lookId: number | null = null;
  let lookLastX = 0;
  let yawDelta = 0;

  const keys = new Set<string>();

  function update() {
    let forward = 0;
    let strafe = 0;
    let sprint = false;

    if (stickId !== null) {
      forward = state.lastStickForward ?? 0;
      strafe = state.lastStickStrafe ?? 0;
      sprint = Math.hypot(forward, strafe) > SPRINT_THRESHOLD;
    }

    if (keys.has('KeyW') || keys.has('ArrowUp')) forward = 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) forward = -1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) strafe = -1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) strafe = 1;
    if (keys.has('ShiftLeft') || keys.has('ShiftRight')) sprint = true;

    state.forward = forward;
    state.strafe = strafe;
    state.sprint = sprint;
  }

  const onPointerDown = (event: PointerEvent) => {
    if (stickId === null && event.clientX < target.clientWidth * 0.5) {
      stickId = event.pointerId;
      stickOriginX = event.clientX;
      stickOriginY = event.clientY;
      state.lastStickForward = 0;
      state.lastStickStrafe = 0;
      target.setPointerCapture?.(event.pointerId);
      return;
    }
    if (lookId === null) {
      lookId = event.pointerId;
      lookLastX = event.clientX;
      target.setPointerCapture?.(event.pointerId);
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerId === stickId) {
      const dx = event.clientX - stickOriginX;
      const dy = event.clientY - stickOriginY;
      const len = Math.hypot(dx, dy);
      const k = len > STICK_RADIUS ? STICK_RADIUS / len : 1;
      state.lastStickForward = (-dy / STICK_RADIUS) * k;
      state.lastStickStrafe = (dx / STICK_RADIUS) * k;
      update();
      return;
    }
    if (event.pointerId === lookId) {
      yawDelta -= (event.clientX - lookLastX) * LOOK_SENSITIVITY;
      lookLastX = event.clientX;
    }
  };

  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerId === stickId) {
      stickId = null;
      state.lastStickForward = 0;
      state.lastStickStrafe = 0;
      update();
    }
    if (event.pointerId === lookId) lookId = null;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    keys.add(event.code);
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') event.preventDefault();
    update();
  };

  const onKeyUp = (event: KeyboardEvent) => {
    keys.delete(event.code);
    update();
  };

  const onContextMenu = (event: Event) => event.preventDefault();

  target.addEventListener('pointerdown', onPointerDown);
  target.addEventListener('pointermove', onPointerMove);
  target.addEventListener('pointerup', onPointerUp);
  target.addEventListener('pointercancel', onPointerUp);
  target.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  update();

  return {
    get state() {
      return state;
    },
    takeYaw() {
      const value = yawDelta;
      yawDelta = 0;
      return value;
    },
    dispose() {
      target.removeEventListener('pointerdown', onPointerDown);
      target.removeEventListener('pointermove', onPointerMove);
      target.removeEventListener('pointerup', onPointerUp);
      target.removeEventListener('pointercancel', onPointerUp);
      target.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
  };
}
