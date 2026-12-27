export function createWorkflowDebugger(breakpoints: Iterable<string>, initialStep = true) {
  const stops = new Set(breakpoints);
  let singleStep = initialStep;
  let resume: ((step: boolean) => void) | undefined;

  return {
    pause() { singleStep = true; },
    pauseBefore(node: string, signal: AbortSignal, betweenSamples = false) {
      if (!singleStep && (betweenSamples || !stops.has(node))) return;
      signal.throwIfAborted();
      return new Promise<void>((resolve, reject) => {
        function abort() {
          resume = undefined;
          reject(signal.reason);
        }
        signal.addEventListener('abort', abort, { once: true });
        resume = (step) => {
          signal.removeEventListener('abort', abort);
          resume = undefined;
          singleStep = step;
          resolve();
        };
      });
    },
    resume: (step: boolean) => resume?.(step),
  };
}
