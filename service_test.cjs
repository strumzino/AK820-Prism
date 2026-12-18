// Compare the tray renderer against Prism's real JS effects and USB layout.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const vm = require('node:vm');
const { keys, fresh, effects, colours, ledFrame } = require('./src/model.js');
const { encode } = require('./src/companion.cjs');
const { liveMap } = vm.runInNewContext(fs.readFileSync('src/hid.js', 'utf8') + '\n({liveMap})', { keys });
const device = { pid: 0x8009, serial: 'AK820' };
const state = { pid: device.pid, clock: 1, timestamp: Date.now(), playing: true, light: fresh() };
assert(encode({}, null).equals(Buffer.alloc(2272)));
assert.throws(() => encode(state, null));
assert.throws(() => encode(state, { ...device, pid: 0x800a }));
assert.throws(() => encode({ ...state, pid: 0xfefe }, { ...device, pid: 0xfefe }));
for (const change of [{ effect: 'Audio' }, { mode: 'paint' }, { palette: ['bad', '#123456'] }, { light: 101 }])
  assert.throws(() => encode({ ...state, light: { ...fresh(), ...change } }, device));

const input = [];
for (const effect of effects.filter((e) => e !== 'Audio')) {
  for (let dir = 0; dir < 6; dir++) {
    for (const indexed of [false, true]) {
      for (const [clock, speed, spread, light, vibrance, palette] of [
        [0.1, 35, 100, 88, 100, fresh().palette],
        [0, 1, 25, 100, 0, ['#ff0088', '#00ff18']],
        [50282.921, 100, 200, 60, 150, ['#BB0042', '#ffe067', '#0cfcd1']],
        [342.33, 51, 94, 93, 14, ['#ff8012', '#432482', '#00dd01', '#229955', ...fresh().palette]],
      ]) {
        const s = { ...fresh(), effect, dir, speed, spread, light, vibrance, palette };
        input.push(encode({ ...state, light: s, clock, indexed }, device, true));
        input.push(liveMap(ledFrame(colours(s, clock), vibrance), false, indexed));
      }
    }
  }
}
const result = spawnSync(process.argv[2], [], { input: Buffer.concat(input), encoding: 'utf8' });
if (result.error) throw result.error;
assert.equal(result.status, 0, result.stderr);
assert.match(result.stdout, new RegExp('PASS ' + input.length / 2 + ' '));
console.log(result.stdout.trim());
