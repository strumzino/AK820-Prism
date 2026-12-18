// Run with Electron. Exercise real BrowserWindow events with the simulated USB board.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'prism-test-')));
require('./src/main.cjs');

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
  await until('previewVisible() && !artBusy');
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
