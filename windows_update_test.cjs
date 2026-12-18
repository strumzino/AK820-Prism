// Exercise the real Windows helper in an isolated copy, without GitHub or a keyboard.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { Readable } = require('node:stream');
const { version } = require('./src/package.json');

async function test() {
  if (process.argv.includes('--apply')) {
    console.log('Testing update using', process.execPath, 'PID', process.pid);
    const { install } = require('./src/update.cjs');
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream('Prism.zip')) hash.update(chunk);
    global.fetch = async () => new Response(Readable.toWeb(fs.createReadStream('Prism.zip')));
    await install({ version, hash: hash.digest('hex'), size: fs.statSync('Prism.zip').size });
    console.log('Update validated. Exiting to allow replacement.');
    return;
  }
  assert.equal(process.platform, 'win32');
  const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'Prism update test '));
  fs.cpSync('win', folder, { recursive: true });
  const notice = path.join(folder, 'START HERE.txt');
  const extra = path.join(folder, 'user.txt');
  fs.writeFileSync(notice, 'old version');
  fs.writeFileSync(extra, 'keep');
  const child = spawnSync(path.join(folder, 'Prism.exe'), [__filename, '--apply'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 90000, stdio: 'inherit',
  });
  assert.equal(child.status, 0, child.error?.message);
  for (let i = 0; i < 120 && fs.readdirSync(folder).some((f) => f.startsWith('.prism-update-')); i++)
    await wait(250);
  assert.deepEqual(fs.readFileSync(notice), fs.readFileSync('START HERE.txt'));
  assert.equal(fs.readFileSync(extra, 'utf8'), 'keep');
  assert(!fs.readdirSync(folder).some((f) => f.startsWith('.prism-update-')));
  console.log('PASS verified ZIP, in-place update, restart and unrelated file preservation');
}
test().catch((error) => { console.error(error); process.exitCode = 1; });
