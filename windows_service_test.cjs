// The editor must actually exit before measuring or claiming its tray session.
// Both sides use simulated USB. Only unpackaged Electron accepts --test-service.
const { spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');

async function editor() {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', process.env.PRISM_TEST_FOLDER);
  const step = process.env.PRISM_TEST_STEP;
  require('./win/resources/prism.asar/main.cjs');
  await app.whenReady();
  const [win] = BrowserWindow.getAllWindows();
  const wc = win.webContents;
  const run = (code) => wc.executeJavaScript(code);
  await new Promise((resolve) => wc.once('did-finish-load', resolve));
  if (step === 'reopen') {
    // Leave the first scan empty, then expose a display and an unrelated
    // receiver before FF13. No manual connect or Start live on reopen.
    await wait(200);
    const helper = new (require('./src/companion.cjs').Companion)(app.getPath('userData'), true);
    const before = helper.peek()?.state;
    assert(before?.active, 'Editor stopped the helper before finding its keyboard');
    await run(fs.readFileSync('fake.js', 'utf8'));
    await run(`
      devices.forEach(d => d.productId = 0x8009);
      const usb = devices;
      sim('rf');
      devices.push(usb[1]);
    `);
    await wait(450);
    assert(helper.peek()?.state.frames > before.frames, 'USB enumeration interrupted playback');
    await run('devices.push(usb[0])');
  }
  await run('startupReady');
  for (let i = 0; i < 100 && !(await run('previewVisible() && !artBusy && !busy')); ++i) await wait(50);
  assert(await run('previewVisible() && !artBusy && lightweight()'));
  if (step !== 'idle') {
    if (step === 'start') {
      await run(fs.readFileSync('fake.js', 'utf8'));
      await run('devices.forEach(d => d.productId = 0x8009); connect(true)');
      await run(`
        s.effect = 'Ripple'; s.speed = 74; s.dir = 1; s.palette = ['#114422', '#3377aa'];
        const reports = [];
        const send = board.control.sendFeatureReport.bind(board.control);
        board.control.sendFeatureReport = async (id, data) => {
          if (reports.length < 19) reports.push(data.slice());
          await send(id, data);
        };
        const expected = ledFrame(colours(s, clock), s.vibrance);
        action('start');
      `);
      for (let i = 0; i < 60 && !(await run('reports.length === 19')); i++) await wait(50);
      assert(await run(`
        reports[2][0] === 128 && reports[6][1] === 35 && reports[6][8] === 9 &&
        reports[15][62] === 170 && reports[15][63] === 85 &&
        reports[16][1] === 2 && reports[17][1] === 240 && reports[18][1] === 32 &&
        keys.every(({id}) => {
          const offset = (id % 16) * 4;
          return reports[7 + Math.floor(id / 16)].slice(offset, offset + 4).join() === [id, ...expected[id]].join();
        })
      `));
      await run('writes = []');
      console.log('PASS all 81 saved per-key colours match the preview before Live');
      // Refuse a stale device identity after the renderer releases its handle.
      // The existing editor must reopen it and resume without a saved write.
      await run('board.pid = 0x800a');
      win.minimize();
      for (let i = 0; i < 100; ++i) {
        if (await run('$("message").textContent.includes("Cannot transfer") && !busy && live && board.liveCount > 1')) break;
        await wait(50);
      }
      assert(await run('!busy && live && board.control.opened && board.liveCount > 1 && $("message").textContent.includes("Cannot transfer")'));
      await run('board.pid = 0x8009');
      win.show();
      win.restore();
      console.log('PASS failed transfer keeps editor streaming');
    } else {
      const info = await run('appInfo.trayState');
      const fps = 1000 * info.frames / (Date.now() - info.timestamp);
      console.log('After Electron exit:', info.frames, 'simulated frames,', fps.toFixed(1), 'fps including restart');
      assert(info.active && info.frames >= 45, 'Helper stopped when the editor exited');
      assert(await run("live && clock > 2 && !loadJSON('resume') && s.effect === 'Ripple' && s.speed === 74 && s.palette[1] === '#3377aa'"));
      console.log('PASS automatic tray restore after late FF13 enumeration alongside receiver');
      await run('action("pause")');
    }
    await wait(350);
    assert(await run('canTransfer() && board.liveCount > 0'));
    assert(await run('!writes.some(p => p[2] === 4 && [19, 35].includes(p[3]) && p[4] === 0)'));
  }
  setTimeout(async () => {
    console.error('Editor did not exit:', await run('[busy, !!live, windowVisible, $("message").textContent]'));
    app.exit(1);
  }, 11000);
  if (step === 'start') win.close();
  else win.minimize();
}

async function verify() {
  const { Companion } = require('./src/companion.cjs');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'Prism tray test '));
  const companion = new Companion(folder, true);
  const launch = (step) => {
    const result = spawnSync(path.resolve('win/electron.exe'), [__filename, '--test-service'], {
      timeout: 25000, stdio: 'inherit',
      env: { ...process.env, PRISM_TEST_FOLDER: folder, PRISM_TEST_STEP: step },
    });
    assert.equal(result.status, 0, result.error?.message || 'Failed step ' + step);
    assert(fs.existsSync(companion.session), 'Missing session after ' + step);
  };
  const measure = (label) => {
    const stats = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $exe = Join-Path $env:PRISM_TEST_FOLDER 'PrismLighting.exe'
      $process = @(Get-Process -Name PrismLighting | Where-Object { $_.Path -eq $exe })
      if ($process.Count -ne 1) { throw 'Expected exactly one tray helper' }
      $p = $process[0]
      $before = $p.TotalProcessorTime
      $time = [Diagnostics.Stopwatch]::StartNew()
      Start-Sleep -Seconds 3
      $p.Refresh()
      $cpu = ($p.TotalProcessorTime - $before).TotalMilliseconds / $time.Elapsed.TotalMilliseconds * 100
      '{0:N1} MiB private, {1:N1} MiB working set, {2:N2}% of one core' -f ($p.PrivateMemorySize64/1MB), ($p.WorkingSet64/1MB), $cpu
    `], { encoding: 'utf8', env: { ...process.env, PRISM_TEST_FOLDER: folder } });
    console.log(label, stats.trim());
  };
  try {
    launch('start');
    measure('Simulated FF13 Live:');
    launch('reopen');
    await wait(1700);
    const back = companion.takeBack();
    assert(back?.state.active && !back.state.playing && back.state.frames >= 20);
    assert.equal(companion.takeBack(), null);
    launch('idle');
    measure('Idle:');
    const idle = companion.takeBack();
    assert(idle && !idle.state.active && idle.state.frames === 0);
    console.log('PASS close, standalone Live, reopen without onboard save, minimise and idle');
  } finally {
    companion.takeBack();
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
}

if (process.versions.electron) editor().catch((error) => {
  console.error(error);
  require('electron').app.exit(1);
});
else verify().catch((error) => { console.error(error); process.exitCode = 1; });
