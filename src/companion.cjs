// The Electron main process is the only source of device identity and key IDs.
// The renderer may supply lighting parameters, never a HID path or report.
const { keys, liveRate, validColour, rgb } = require('./model.js');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function encode(state, device, reconnect) {
  const data = Buffer.alloc(2272);
  if (!state.light) return data;
  const s = state.light;
  const effect = ['Flow', 'Pulse', 'Orbit', 'Ripple', 'Sparkle'].indexOf(s.effect);
  const range = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  if (!device || state.pid !== device.pid || ![0x8009, 0x800a].includes(device.pid) ||
      typeof device.serial !== 'string' || device.serial.length > 127 || device.serial.includes('\0') ||
      s.mode !== 'live' || effect < 0 || !Array.isArray(s.palette) || !range(s.palette.length, 2, 8) ||
      !s.palette.every(validColour) || !range(s.speed, 1, 100) || !range(s.spread, 25, 200) ||
      !range(s.dir, 0, 5) || !range(s.light, 0, 100) || !range(s.vibrance, 0, 150) ||
      !Number.isFinite(state.clock) || Math.abs(state.clock) > 1e12 || !range(state.timestamp, 0, 1e15))
    throw Error('Cannot transfer this device or Live effect to the tray.');

  data.writeUInt16LE(device.pid);
  data.set([effect, s.palette.length, +!!state.playing, +!!state.indexed, +!!reconnect], 2);
  s.palette.forEach((colour, i) => data.set(rgb(colour), 8 + i * 3));
  const radial = s.effect === 'Orbit' || s.effect === 'Ripple';
  const rate = liveRate(s.speed) * (radial && s.dir % 2 ? -1 : 1);
  let offset = 32;
  function put(...values) {
    for (const v of values) offset = data.writeDoubleLE(v, offset);
  }
  put(state.clock, state.timestamp, rate, s.light / 100, 1 + s.vibrance * 0.012);
  for (const { id, u: x, v: y } of keys) {
    const w = 100 / s.spread;
    const hash = Math.sin(id * 771) * 8301.3;
    const seed = hash - Math.floor(hash);
    let position = [x, 1 - x, y, 1 - y, (x + y) / 2, 1 - (x + y) / 2][s.dir] * w;
    if (s.effect === 'Orbit') position = Math.atan2((y - 0.5) * 0.46, x - 0.5) / (2 * Math.PI) * w + (s.dir >> 1) / 4;
    if (s.effect === 'Ripple') position = Math.hypot(x - 0.5, (y - 0.5) * 0.46) * 2 * w;
    if (s.effect === 'Pulse') position *= 0.28;
    if (s.effect === 'Sparkle') position += seed;
    put(id, position, seed);
  }
  data.write(device.serial, offset, 'utf16le');
  return data;
}

// A one-use window title distinguishes a running helper from a stale session
// left by Quit, a crash, or a reboot. No listener or polling in the editor.
function contact(title, stop) {
  const user = require('@koromix/koffi-win32-x64').load('user32.dll');
  const find = user.func('void *FindWindowW(const char16_t *, const char16_t *)');
  const send = user.func('intptr_t SendMessageTimeoutW(void *, uint32_t, uintptr_t, intptr_t, uint32_t, uint32_t, uintptr_t *)');
  const hwnd = find('PrismLightingHost', title);
  if (!hwnd) return null;
  const reply = new BigUint64Array(1);
  if (!send(hwnd, stop ? 0x8002 : 0x8004, 0, 0, 3, 4000, reply))
    throw Error('The background process is still using the keyboard. Quit it from the tray and reopen Prism.');
  return Number(reply[0]);
}

class Companion {
  constructor(folder, simulate = false) {
    this.folder = folder;
    this.simulate = simulate;
    this.session = path.join(folder, 'tray-session.json');
  }

  // Reopening the editor must not stop the stream during USB enumeration.
  // Older helpers return zero for the new status query but still own the HID.
  readSession(stop) {
    if (!fs.existsSync(this.session)) return null;
    const { title, device, state } = JSON.parse(fs.readFileSync(this.session, 'utf8'));
    if (!/^Prism-[a-f0-9]{32}$/.test(title)) throw Error('Invalid tray session. Quit the tray app and remove tray-session.json.');
    const response = contact(title, stop);
    if (stop || response === null) fs.unlinkSync(this.session);
    if (response === null) return null;
    if (!stop && !response) return { device, state: { ...state, active: !!state.light } };
    const code = response % 8;
    return {
      device,
      state: {
        ...state, active: code === 2 || code === 3, indexed: code === 3,
        frames: Math.floor(response / 8), failed: code === 5,
      },
    };
  }

  peek() {
    return this.readSession(false);
  }

  takeBack() {
    return this.readSession(true);
  }

  async launch(state, device, reconnect) {
    const data = encode(state, device, reconnect);
    const title = 'Prism-' + randomBytes(16).toString('hex');
    // Embed the helper in app.asar so older portable updaters can install it.
    // Only extract the exact packaged executable, never a downloaded script.
    const exe = path.join(this.folder, 'PrismLighting.exe');
    const binary = fs.readFileSync(path.join(__dirname, 'PrismLighting.exe'));
    if (!fs.existsSync(exe) || !fs.readFileSync(exe).equals(binary)) {
      const temp = exe + '.' + title;
      fs.writeFileSync(temp, binary, { flag: 'wx' });
      fs.renameSync(temp, exe);
    }
    const pending = this.session + '.' + title;
    fs.writeFileSync(pending, JSON.stringify({ title, device, state }), { flag: 'wx' });
    fs.renameSync(pending, this.session);
    const child = spawn(exe, [title, String(process.pid), this.simulate ? 'simulate' : 'live'], {
      detached: true, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => child.kill(), 6000);
        child.once('error', (e) => { clearTimeout(timer); reject(e); });
        child.once('exit', () => {
          clearTimeout(timer);
          reject(Error('Background lighting could not start. Check the USB connection and close other RGB software.'));
        });
        child.stdin.on('error', () => child.kill());
        child.stdout.setEncoding('utf8');
        let line = '';
        child.stdout.on('data', (part) => {
          line += part;
          if (line === 'READY\n') { clearTimeout(timer); resolve(); }
        });
        child.stdin.end(data);
      });
    } catch (error) {
      fs.rmSync(this.session, { force: true });
      throw error;
    }
    child.stdout.destroy();
    child.unref();
    return child.pid;
  }
}

module.exports = { encode, Companion };
