/** One session owns its listeners and resources. Release is idempotent and a broken
 * disposer cannot prevent the rest of the resources from being freed. */
export function createSessionScope(onCleanupError: (error: unknown) => void) {
  const controller = new AbortController();
  const cleanups: Array<() => void> = [];
  return {
    controller, cleanups,
    release(): boolean {
      if (controller.signal.aborted) return false;
      controller.abort();
      while (cleanups.length) {
        const cleanup = cleanups.pop()!;
        try { cleanup(); } catch (error) {
          try { onCleanupError(error); } catch { /* logging cannot interrupt cleanup */ }
        }
      }
      return true;
    },
  };
}
