/**
 * 任务系统：完全数据驱动，不针对任何层级硬编码。
 *
 * 一个关卡提供 QuestDef[]，运行时用 QuestLog 跟踪进度。
 * 步骤可以带 requires（前置步骤 id），用来表达「先开两个配电箱才能拉总闸」。
 */

export interface QuestStepDef {
  readonly id: string;
  readonly text: string;
  /** 需要几个计数单位（默认 1） */
  readonly need?: number;
  /** 前置步骤：这些 id 全部完成后本步骤才会显现为「可推进」 */
  readonly requires?: readonly string[];
}

export interface QuestDef {
  readonly id: string;
  readonly title: string;
  readonly steps: readonly QuestStepDef[];
}

export interface QuestStepState {
  readonly def: QuestStepDef;
  progress: number;
  done: boolean;
  /** 前置未满足时为 false，面板上显示为暗色 */
  unlocked: boolean;
}

export interface QuestState {
  readonly def: QuestDef;
  readonly steps: QuestStepState[];
  /** 整条任务完成 */
  done: boolean;
}

export type QuestEvent =
  | { type: 'progress'; quest: string; step: string; progress: number; need: number }
  | { type: 'step-done'; quest: string; step: string }
  | { type: 'quest-done'; quest: string }
  | { type: 'unlocked'; quest: string; step: string };

export type QuestListener = (event: QuestEvent) => void;

/** Rebuild old count-only objectives without counting already recorded props twice. */
export function savedObjectiveIds(
  ids: readonly string[], states: Readonly<Record<string, string>> | undefined, count: number,
): string[] {
  const recorded = ids.filter(id => states?.[id] === 'active');
  const missing = Math.max(0, Math.floor(count) - recorded.length);
  return [...recorded, ...ids.filter(id => states?.[id] === undefined).slice(0, missing)];
}

export class QuestLog {
  private readonly states = new Map<string, QuestState>();
  private readonly listeners = new Set<QuestListener>();

  constructor(defs: readonly QuestDef[], private readonly onListenerError: (error: unknown) => void = () => {}) {
    for (const def of defs) {
      const steps: QuestStepState[] = def.steps.map((step) => ({
        def: step,
        progress: 0,
        done: false,
        unlocked: !step.requires || step.requires.length === 0,
      }));
      this.states.set(def.id, { def, steps, done: false });
    }
  }

  onChange(listener: QuestListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get all(): QuestState[] {
    return [...this.states.values()];
  }

  get(id: string): QuestState | undefined {
    return this.states.get(id);
  }

  /**
   * 推进一步。amount 默认 1。
   * 前置没满足、步骤已完成、任务已完成都直接返回 false。
   */
  advance(questId: string, stepId: string, amount = 1): boolean {
    // amount 为负会把进度拉成负数，NaN 会让 progress 永久 NaN、这一步再也完成不了
    if (!Number.isFinite(amount) || amount <= 0) return false;
    const state = this.states.get(questId);
    if (!state || state.done) return false;

    const step = state.steps.find((s) => s.def.id === stepId);
    if (!step || step.done || !step.unlocked) return false;

    const need = step.def.need ?? 1;
    step.progress = Math.min(need, step.progress + amount);
    const events: QuestEvent[] = [{
      type: 'progress',
      quest: questId,
      step: stepId,
      progress: step.progress,
      need,
    }];

    if (step.progress >= need) {
      step.done = true;
      events.push({ type: 'step-done', quest: questId, step: stepId });
    }

    this.refreshUnlocks(state, events);
    this.checkDone(state, events);
    this.publish(events);
    return true;
  }

  /** 直接把某一步标记完成（用于「拉下总闸」这类一次性事件） */
  complete(questId: string, stepId: string): boolean {
    const state = this.states.get(questId);
    if (!state) return false;
    const step = state.steps.find((s) => s.def.id === stepId);
    if (!step || step.done || !step.unlocked) return false;
    step.progress = step.def.need ?? 1;
    step.done = true;
    const events: QuestEvent[] = [{ type: 'step-done', quest: questId, step: stepId }];
    this.refreshUnlocks(state, events);
    this.checkDone(state, events);
    this.publish(events);
    return true;
  }

  /** Roll back a failed terminal transaction without leaving dependent tasks unlocked. */
  resetStep(questId: string, stepId: string): void {
    const state = this.states.get(questId);
    if (!state) return;
    const step = state.steps.find(s => s.def.id === stepId);
    if (!step) return;
    step.progress = 0; step.done = false;
    for (const s of state.steps) {
      s.unlocked = (s.def.requires ?? []).every(id => state.steps.some(r => r.def.id === id && r.done));
      if (!s.unlocked) { s.progress = 0; s.done = false; }
    }
    state.done = state.steps.every(s => s.done);
    this.publish([{type: 'progress', quest: questId, step: stepId, progress: 0, need: step.def.need ?? 1}]);
  }

  /** 某步骤的当前进度（已推进的数量） */
  stepProgress(questId: string, stepId: string): number {
    return this.states.get(questId)?.steps.find((s) => s.def.id === stepId)?.progress ?? 0;
  }

  isStepDone(questId: string, stepId: string): boolean {
    return this.states.get(questId)?.steps.find((s) => s.def.id === stepId)?.done ?? false;
  }

  /** 当前应该高亮的步骤（第一个未完成的） */
  currentStep(questId: string): QuestStepState | null {
    const state = this.states.get(questId);
    if (!state) return null;
    return state.steps.find((s) => !s.done && s.unlocked) ?? null;
  }

  /** 进度摘要，面板顶部「1/3」用 */
  summary(questId: string): { done: number; total: number } {
    const state = this.states.get(questId);
    if (!state) return { done: 0, total: 0 };
    return {
      done: state.steps.filter((s) => s.done).length,
      total: state.steps.length,
    };
  }

  private refreshUnlocks(state: QuestState, events: QuestEvent[]): void {
    for (const step of state.steps) {
      if (step.unlocked || step.done) continue;
      const requires = step.def.requires ?? [];
      const ok = requires.every((id) => state.steps.find((s) => s.def.id === id)?.done === true);
      if (ok) {
        step.unlocked = true;
        events.push({ type: 'unlocked', quest: state.def.id, step: step.def.id });
      }
    }
  }

  private checkDone(state: QuestState, events: QuestEvent[]): void {
    if (state.done) return;
    if (state.steps.every((s) => s.done)) {
      state.done = true;
      events.push({ type: 'quest-done', quest: state.def.id });
    }
  }

  /** Commit state and dependencies before notifying the UI. A broken observer must
   * not leave a completed task locked or interrupt item/prop operations. */
  private publish(events: readonly QuestEvent[]): void {
    for (const event of events) for (const listener of [...this.listeners]) {
      try { listener(event); }
      catch (error) { try { this.onListenerError(error); } catch { /* observer logging is optional */ } }
    }
  }
}
