const { setTimeout: wait } = require('node:timers/promises');

// Windows can coalesce a hidden Chromium window's short timeouts. A single
// FF13 frame needs eleven separate 2–5 ms waits. Sleep on a high-resolution
// kernel timer without spinning, blocking the UI or changing system resolution.
function windowsWait() {
  const koffi = require('@koromix/koffi-win32-x64');
  const kernel = koffi.load('kernel32.dll');
  const create = kernel.func('void *CreateWaitableTimerExW(void *, void *, uint32_t, uint32_t)');
  const set = kernel.func('int SetWaitableTimer(void *, const int64_t *, int, void *, void *, int)');
  const sleep = kernel.func('uint32_t WaitForSingleObject(void *, uint32_t)');
  const close = kernel.func('int CloseHandle(void *)');
  return async (ms) => {
    // CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, SYNCHRONIZE | TIMER_MODIFY_STATE.
    const timer = create(null, null, 2, 0x100002);
    if (!timer) return wait(ms); // Windows versions before 10 1803.
    try {
      // A negative due time is relative, in units of 100 ns.
      const due = BigInt64Array.of(-BigInt(Math.ceil(ms * 10000)));
      if (!set(timer, due, 0, null, null, 0)) return wait(ms);
      await new Promise((resolve, reject) => {
        sleep.async(timer, 1000, (error, status) => {
          if (error || status !== 0) reject(error || Error('USB timing wait failed.'));
          else resolve();
        });
      });
      return true;
    } finally {
      close(timer);
    }
  };
}

let delay;
module.exports = (ms) => {
  if (!delay) {
    delay = wait;
    if (process.platform === 'win32' && process.arch === 'x64') {
      try {
        delay = windowsWait();
      } catch (error) {
        console.warn('Using standard Live timers', error.message);
      }
    }
  }
  return delay(ms);
};
