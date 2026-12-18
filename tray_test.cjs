// Run with Electron. Exercise real BrowserWindow events with the simulated USB board.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'prism-test-')));
const source = process.argv.includes('--packed') ? './win/resources/prism.asar' : './src';
require(source + '/main.cjs');

app.whenReady().then(async () => {
  const [win] = BrowserWindow.getAllWindows();
  const wc = win.webContents;
  const run = (code) => wc.executeJavaScript(code);
  async function until(condition) {
    for (let i = 0; i < 100; i++) {
      if (await run(condition)) return;
      await wait(50);
    }
    throw Error(condition);
  }
  await new Promise((resolve) => wc.once('did-finish-load', resolve));
  if (process.platform === 'win32' && process.argv.includes('--packed')) {
    assert.equal(await require(source + '/live-timer.cjs')(2), true, 'Native Windows timer unavailable');
    console.log('PASS packaged high-resolution Windows timer');
  }
  await until('previewVisible() && !artBusy && !busy');
  await run(fs.readFileSync(path.join(__dirname, 'fake.js'), 'utf8'));
  await run(`
    let draws = 0, artDraws = 0;
    const originalDraw = draw, originalArt = showArt;
    draw = () => { draws++; originalDraw(); };
    showArt = () => { artDraws++; originalArt(); };
    void 0;
  `);
  await until('draws > 1');
  await run('action("connect")');
  // Record actual frame commits inside the renderer. No executeJavaScript
  // calls during a sample, which might themselves wake a background page.
  await run(`
    const commits = [];
    // Model timer coalescing on a minimized Windows desktop, even if the CI
    // host normally grants high-resolution browser timers.
    const browserTimeout = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) =>
      browserTimeout(fn, previewVisible() ? ms : Math.max(16, ms), ...args);
    const send = board.control.sendFeatureReport.bind(board.control);
    board.control.sendFeatureReport = async (id, data) => {
      await send(id, data);
      if (data[0] === 4 && data[1] === 2) commits.push(performance.now());
    };
    void 0;
  `);
  async function sample(label, duration) {
    await run('commits.length = 0');
    await wait(duration);
    const times = await run('commits.slice()');
    const gaps = times.slice(1).map((time, i) => time - times[i]).sort((a, b) => a - b);
    const fps = (1000 * times.length) / duration;
    const p95 = gaps[Math.floor(gaps.length * 0.95)];
    console.log(label, times.length, 'frames,', fps.toFixed(1), 'fps, p95 gap', Math.round(p95), 'ms');
    assert(times.length > 2, label + ' stopped');
    return { fps, p95 };
  }
  win.minimize();
  await until('!previewVisible() && !previewRequest');
  assert(wc.getBackgroundThrottling());
  const idle = await run('[draws, artDraws, clock, writes.length]');
  await wait(1100);
  assert.deepEqual(await run('[draws, artDraws, clock, writes.length]'), idle);
  console.log('PASS idle window has no preview frames or HID traffic');

  await run('action("start")');
  assert(!wc.getBackgroundThrottling());
  await until('board.liveCount >= 5');
  assert.deepEqual(await run('[draws, artDraws]'), idle.slice(0, 2));
  assert(await run('!previewRequest && live && clock > 0'));
  await run('action("stop")');
  await until('!live && !previewRequest');
  assert(wc.getBackgroundThrottling());
  console.log('PASS hidden USB streaming continues without previews and releases the timer override');

  win.restore();
  win.show();
  await until('previewVisible() && previewRequest && draws > ' + (idle[0] + 2));
  await run('action("start")');
  await sample('Visible', 3000);
  const speed = await run('s.speed');
  win.minimize();
  await until('!previewVisible() && !previewRequest');
  const hidden = await run('[draws, artDraws]');
  const tray = await sample('Minimized', 15000);
  assert(tray.fps >= 15 && tray.p95 < 95, 'USB cadence degraded while minimized');
  assert(await run('Number(board.liveFPS) > 0 && !board.liveDrops'));
  assert.deepEqual(await run('[draws, artDraws]'), hidden);
  assert(!wc.getBackgroundThrottling());
  win.show();
  win.restore();
  await until('previewVisible() && previewRequest');
  await sample('Restored', 3000);
  assert.equal(await run('s.speed'), speed);
  await run('action("stop")');
  assert(wc.getBackgroundThrottling());
  await run('action("pause")');
  assert(await run('!previewRequest'));
  await run('action("mode:builtin")');
  await run('action("applyLight"); void 0');
  await until('busy');
  win.hide();
  await until('!previewVisible() && !previewRequest');
  assert(!wc.getBackgroundThrottling());
  await until('!busy && writes.at(-1)[3] === 240');
  assert(wc.getBackgroundThrottling());
  win.show();
  await until('previewVisible() && previewRequest');
  await run('action("mode:paint")');
  assert(await run('!previewRequest'));
  console.log('PASS restore, pause, background save and static editor');
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
