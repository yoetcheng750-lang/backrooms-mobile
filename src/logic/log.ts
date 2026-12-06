/**
 * 轻量错误日志：记录按钮失效、存档失败、状态异常。
 * 存在 localStorage，最近 50 条，开发者面板可查看。
 */

const LOG_KEY = 'backrooms.errors.v1';
const MAX_ENTRIES = 50;

export interface LogEntry {
  time: number;
  tag: string;
  message: string;
  detail?: string;
}

function read(): LogEntry[] {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is LogEntry =>
      !!item && typeof item === 'object' && typeof (item as LogEntry).message === 'string');
  } catch {
    return [];
  }
}

function write(entries: LogEntry[]): void {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    /* 存储满了也不能让日志本身崩掉 */
  }
}

export function logError(tag: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const detail = error instanceof Error ? error.stack?.split('\n').slice(0, 4).join('\n') : undefined;
  const entries = read();
  entries.push({ time: Date.now(), tag, message, detail });
  write(entries);

  // 同时打到控制台，方便连 USB 调试时看
  console.error(`[${tag}]`, error);
}

export function listErrors(): LogEntry[] {
  return read();
}

export function clearErrors(): void {
  try {
    localStorage.removeItem(LOG_KEY);
  } catch {
    /* 忽略 */
  }
}

export function formatErrors(limit = 8): string {
  const entries = read().slice(-limit).reverse();
  if (entries.length === 0) return '无错误记录';
  return entries
    .map((entry) => {
      const time = new Date(entry.time);
      const pad = (n: number): string => String(n).padStart(2, '0');
      return `${pad(time.getHours())}:${pad(time.getMinutes())}:${pad(time.getSeconds())} [${entry.tag}] ${entry.message}`;
    })
    .join('\n');
}

/** 全局兜底：未捕获的错误也记一笔 */
/** 重复安装会让同一个错误被记多次，用一个模块级标记挡住 */
let hookInstalled = false;

export function installGlobalErrorHook(): void {
  if (hookInstalled) return;
  hookInstalled = true;
  window.addEventListener('error', (event) => {
    logError('window-error', event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    logError('unhandled-rejection', event.reason);
  });
}
