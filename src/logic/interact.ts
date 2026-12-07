import { isWalkable, type MazeGrid } from './maze';
import { CELL_SIZE_METERS } from './maze';

/**
 * 交互系统：距离 + 视线 + 朝向 + 冷却，全部数据驱动。
 *
 * 关卡只负责往注册表里塞 Interactable，不关心怎么判定。
 */

export interface Interactable {
  readonly id: string;
  /** 世界坐标（米） */
  readonly x: number;
  readonly z: number;
  /** 可交互半径（米） */
  readonly radius: number;
  /** 交互键上的提示文字；返回 null 表示当前不可交互 */
  label(): string | null;
  /** 触发交互；返回 true 表示这次交互生效 */
  onInteract(): boolean;
  /** 交互后的冷却（秒），防止连点重复触发 */
  readonly cooldown?: number;
}

export interface InteractTarget {
  readonly item: Interactable;
  readonly label: string;
  readonly distance: number;
}

const DEFAULT_COOLDOWN = 0.6;
/** 玩家朝向与目标的夹角余弦下限，约 75° 视野锥 */
const FACING_DOT = 0.26;

export class InteractRegistry {
  private readonly items = new Map<string, Interactable>();
  private readonly cooldowns = new Map<string, number>();
  private current: InteractTarget | null = null;

  add(item: Interactable): void {
    this.items.set(item.id, item);
  }

  remove(id: string): void {
    this.items.delete(id);
    this.cooldowns.delete(id);
    if (this.current?.item.id === id) this.current = null;
  }

  clear(): void {
    this.items.clear();
    this.cooldowns.clear();
    this.current = null;
  }

  get size(): number {
    return this.items.size;
  }

  /**
   * 每帧调用：选出玩家正面对、看得见、够得到的最近目标。
   * yaw 是玩家朝角（弧度），与 world 的约定一致。
   */
  update(grid: MazeGrid, px: number, pz: number, yaw: number, dt: number): InteractTarget | null {
    // 冷却递减；异常帧时间不得污染冷却表。
    const elapsed = Number.isFinite(dt) && dt > 0 ? dt : 0;
    for (const [id, left] of this.cooldowns) {
      const next = left - elapsed;
      if (next <= 0) this.cooldowns.delete(id);
      else this.cooldowns.set(id, next);
    }

    const dirX = Math.cos(yaw);
    const dirZ = Math.sin(yaw);

    let best: InteractTarget | null = null;
    let bestScore = Infinity;

    for (const item of this.items.values()) {
      if (this.cooldowns.has(item.id)) continue;

      const dx = item.x - px;
      const dz = item.z - pz;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq > item.radius * item.radius) continue;
      const distance = Math.sqrt(distanceSq);

      // 朝向：距离很近时不看方向也能交互
      if (distance > 0.6) {
        const dot = (dx / distance) * dirX + (dz / distance) * dirZ;
        if (dot < FACING_DOT) continue;
      }

      if (!this.hasLineOfSight(grid, px, pz, item.x, item.z)) continue;

      const label = item.label();
      if (!label) continue;

      // 优先选更近、更居中的
      const score = distance;
      if (score < bestScore) {
        bestScore = score;
        best = { item, label, distance };
      }
    }

    this.current = best;
    return best;
  }

  get target(): InteractTarget | null {
    return this.current;
  }

  /** 触发当前目标；返回触发的标签，没有目标则返回 null */
  trigger(): string | null {
    const target = this.current;
    if (!target) return null;
    if (this.cooldowns.has(target.item.id)) return null;

    const ok = target.item.onInteract();
    if (ok) {
      this.cooldowns.set(target.item.id, target.item.cooldown ?? DEFAULT_COOLDOWN);
      this.current = null;
    }
    return ok ? target.label : null;
  }

  /** 网格视线：沿两点连线采样，遇到不可通行的格子就判定被遮挡 */
  private hasLineOfSight(grid: MazeGrid, x0: number, z0: number, x1: number, z1: number): boolean {
    const dist = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(2, Math.ceil(dist / (CELL_SIZE_METERS * 0.5)));

    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      const cellX = Math.floor(x / CELL_SIZE_METERS);
      const cellY = Math.floor(z / CELL_SIZE_METERS);
      if (!isWalkable(grid, cellX, cellY)) return false;
    }
    return true;
  }
}
