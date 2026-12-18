// Protocol details and hardware references are listed in README.md.
// The renderer has no raw report editor. Only named actions below can send data.
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const liveWait = (ms) => window.prism?.liveWait ? window.prism.liveWait(ms) : pause(ms);
const usbIDs = [0x8009, 0x800a, 0x880d];
const deviceIDs = [...usbIDs, 0xfdfd, 0xfefe];
const b16 = (a, i) => a[i] + 256 * a[i + 1];
const asBytes = (v) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
function need(test, message) {
  if (!test) throw new Error(message);
}
function packet(n, fields = []) {
  const a = new Uint8Array(n);
  a.set(fields);
  return a;
}
function trailer(data, index = data.length - 2) {
  data.set([170, 85], index);
  return data;
}
function header(op, n = 0, slot = 0) {
  const b = packet(64, [4, op, slot]);
  b[8] = n;
  b[9] = n >> 8;
  return b;
}
function radioPacket(op, payload = [], index = 0) {
  need(payload.length <= 28, 'Receiver packet too large');
  const r = packet(32, [op, payload.length, index, ...payload]);
  r[31] = r.reduce((a, b) => a + b, 0);
  return r;
}
function lightPacket(s, aa = false, custom = false) {
  const b = trailer(packet(64), 14);
  if (aa) b[4] = 255;
  if (custom) {
    b[0] = 128;
    b[9] = 5;
    return b;
  }
  if (!s.builtin) return b;
  b[0] = s.builtin;
  b.set(rgb(s.colour), 1);
  b[8] = Number(s.rainbow || [6, 8].includes(s.builtin));
  b[9] = s.bLevel;
  b[10] = s.builtin === 1 ? 0 : s.bSpeed;
  if ([10, 11, 12, 16, 18].includes(s.builtin)) b[11] = s.builtin === 10 ? (s.bDir ? 2 : 3) : s.bDir;
  return b;
}
function staticMap(frame, aa) {
  const p = aa ? packet(512) : trailer(packet(576));
  if (aa) for (let n = 0; n < 128; n++) p[4 * n] = n;
  for (const k of keys) {
    const i = aa ? k.slot : k.id;
    p.set([i, ...frame[k.id]], i * 4);
  }
  return p;
}
// USB FF13 expects eight packets of 16 records, with no table trailer.
// Default to physical layout order. Some setups use LED-indexed records.
function liveMap(frame, aa, indexed = false) {
  const p = packet(aa ? keys.length * 4 : 512);
  keys.forEach((k, i) => p.set([aa ? k.slot : k.id, ...frame[k.id]], (indexed && !aa ? k.id : i) * 4));
  return p;
}
function keyReport(usage, mods = 0) {
  return usage >= 224 ? [2, mods | (1 << (usage - 224)), 0, 0] : [2, mods, usage, 0];
}
function layerTable(map, layer, aa, defaults) {
  const p = aa ? defaults.slice() : trailer(packet(576));
  for (const k of keys) {
    const slot = aa ? k.slot : k.id;
    if (!locked(k.id, layer) && map[k.id]) p.set(map[k.id], slot * 4);
    else if (!aa && layer === 'base') p.set(keyReport(k.usage), slot * 4);
  }
  return p;
}
function macroBank(list, aa) {
  const a = packet(3584);
  let at = 400;
  list.forEach((m, index) => {
    if (!m.steps.length) return;
    const events = [];
    for (const step of m.steps) {
      const codes = [
        ...seq(0, 4)
          .filter((j) => step.mods & (1 << j))
          .map((j) => 224 + j),
        step.key,
      ];
      const tap = [...codes, ...codes.slice().reverse()];
      tap.forEach((c, j) => {
        const down = j < codes.length,
          wait = j === tap.length - 1 ? step.wait : 20;
        if (aa) events.push([wait, wait >> 8, c, down ? 176 : 48]);
        else events.push([0, 0, c, down ? 176 : 48], [wait, wait >> 8, 0, 80]);
      });
    }
    need(at + (aa ? 4 : 8) + 4 * events.length < 3584, 'Too many macro steps. Remove some steps.');
    a.set([at, at >> 8], index * 4);
    const count = events.length * (aa ? 2 : 1);
    a.set([count, count >> 8], at);
    at += aa ? 4 : 8;
    for (const ev of events) {
      a.set(ev, at);
      at += 4;
    }
  });
  if (aa) return a.slice(0, at);
  const len = (Math.ceil(at / 64) + 1) * 64;
  need(len <= 3584, 'Macros exceed the keyboard memory.');
  return trailer(a.slice(0, len));
}
function matchReport(c, kind, length) {
  return (c[kind + 'Reports'] || []).some(
    (r) =>
      r.reportId === 0 && r.items.reduce((sum, i) => sum + i.reportCount * i.reportSize, 0) === length * 8,
  );
}
function classify(devices) {
  const choices = devices.filter((d) => d.vendorId === 0x0c45 && deviceIDs.includes(d.productId));
  need(
    choices.length,
    'No AK820 Pro selected. Close AJAZZ software and check the keyboard mode and cable.',
  );
  const pid = choices[0].productId;
  need(
    choices.every((d) => d.productId === pid),
    'Select just one keyboard or receiver.',
  );
  const flatten = (c) => [c, ...(c.children || []).flatMap(flatten)];
  const find = (page, kind, size, usage) => {
    const hits = choices.filter((d) =>
      d.collections
        .flatMap(flatten)
        .some((c) => c.usagePage === page && (!usage || usage === c.usage) && matchReport(c, kind, size)),
    );
    need(hits.length < 2, 'Multiple matching interfaces. Connect only one AK820 Pro.');
    return hits[0];
  };
  const legacy = find(0xff13, 'feature', 64, 1);
  const pixels = find(0xff68, 'output', 4096, 0x61);
  const webPixels = find(0xff67, 'output', 4104);
  const wireless = pid === 0xfdfd || pid === 0xfefe;
  const radio = find(0xff60, 'output', 32, 0x61);
  const unsupported =
    'Unrecognised AK820 Pro interface. No settings were written. Check USB mode or try the other connection.';
  if (pid === 0xfdfd) {
    need(radio, unsupported);
    return { control: radio, wireless, pid, aa: false };
  }
  const webControl = wireless
    ? find(0xff60, 'output', 64) || radio
    : find(0xff68, 'output', 64) || find(0xff68, 'output', 32);
  if (!wireless && legacy && !webPixels && !webControl && pid !== 0x880d) {
    return { control: legacy, screen: pixels, wireless, pid, aa: false };
  }
  need(webControl && !pixels, unsupported);
  return {
    control: webControl,
    screen: wireless ? null : webPixels,
    wireless,
    pid,
    aa: true,
    bytes: webControl.collections.flatMap(flatten).some((c) => matchReport(c, 'output', 64)) ? 64 : 32,
  };
}
async function exchange(dev, out, accept, ms = 2400) {
  let timer, listener;
  try {
    const answer = new Promise((resolve, reject) => {
      listener = (e) => {
        if (e.reportId !== 0) return;
        const a = asBytes(e.data);
        if (accept(a)) resolve(a.slice());
      };
      dev.addEventListener('inputreport', listener);
      timer = setTimeout(
        () => reject(new Error('No acknowledgement. Wake the keyboard and reconnect.')),
        ms,
      );
    });
    return (await Promise.all([answer, dev.sendReport(0, out)]))[0];
  } finally {
    clearTimeout(timer);
    dev.removeEventListener('inputreport', listener);
  }
}
class Board {
  constructor(devices) {
    Object.assign(this, classify(devices));
    this.limit = 140;
    this.closed = false;
  }
  async open() {
    const d = this.control;
    if (!d.opened) await d.open();
    if (this.aa) {
      const info = await this.aaIO(0x10, 48);
      need(
        b16(info, 4) === 0x0c45 && usbIDs.includes(b16(info, 6)) && (!this.wireless || info[16] === 2),
        'This interface did not identify a supported AK820 Pro. Try a direct USB cable.',
      );
      need(this.wireless || b16(info, 6) === this.pid, 'Mismatched keyboard ID.');
      this.info = info;
      this.limit = Math.min(140, b16(info, 22) || 30);
      if (info[28] === 255) this.screen = null;
      this.battery = info[17];
    } else if (this.wireless) await this.wake();
    return this;
  }
  async close() {
    this.closed = true;
    await Promise.allSettled(
      [...new Set([this.control, this.screen])].filter((d) => d?.opened).map((d) => d.close()),
    );
  }
  get supportsLive() {
    return !this.wireless || (this.aa && this.bytes === 64 && this.info?.[31] === 1);
  }
  get title() {
    return this.wireless ? '2.4 GHz' : 'USB';
  }
  get desc() {
    return (
      this.title +
      ' · 0C45 / ' +
      this.pid.toString(16).toUpperCase() +
      ' · ' +
      (this.aa ? 'AA' : this.wireless ? 'FF60' : 'FF13')
    );
  }
  async aaIO(cmd, data, offset = 0, final = true) {
    const read = typeof data === 'number',
      len = read ? data : data.length,
      size = this.bytes - 8,
      result = packet(len);
    for (let j = 0; j < len; j += size) {
      const count = Math.min(len - j, size),
        a = j + offset;
      const b = packet(this.bytes, [170, cmd, count, a, a >> 8, 0, Number(final && j + count === len)]);
      if (!read) b.set(data.subarray(j, j + count), 8);
      const r = await exchange(
        this.control,
        b,
        (p) => p[0] === 85 && p[1] === cmd && (!read || b16(p, 3) === a),
      );
      if (read) {
        need(r.length >= count + 8, 'Incomplete keyboard reply.');
        result.set(r.slice(8, 8 + count), j);
      }
    }
    return result;
  }
  async wake() {
    await this.control.sendReport(0, radioPacket(2));
    await pause(40);
    const r = await exchange(
      this.control,
      radioPacket(32, [0]),
      (a) => a[0] === 32 && a[1] === 1 && a[2] === 0,
      1400,
    );
    this.battery = r[3];
    this.last = Date.now();
    await pause(500);
  }
  async radio(op, data, index = 0) {
    if (!this.last || Date.now() - this.last > 4000) await this.wake();
    await this.control.sendReport(0, radioPacket(op, data, index));
  }
  async command(op, n = 0, slot = 0) {
    await pause(42);
    await this.control.sendFeatureReport(0, header(op, n, slot));
    await pause(220);
    for (let i = 0; i < 70; i++) {
      const r = asBytes(await this.control.receiveFeatureReport(0));
      if (r[0] === 4 && r[1] === op && r[3]) {
        need(
          r[3] === 1,
          'Keyboard rejected command ' +
            op.toString(16).toUpperCase() +
            '. Check the keyboard mode before retrying.',
        );
        return r;
      }
      await pause(60);
    }
    throw new Error(
      'Keyboard did not confirm command ' + op.toString(16).toUpperCase() + '. Reconnect before retrying.',
    );
  }
  async write(op, data, slot = 0, finish = true) {
    need(data.length % 64 === 0, 'Bad transfer size');
    await this.command(op === 0x15 ? 0x19 : 0x18);
    await this.command(op, data.length / 64, slot);
    await pause(120);
    for (let j = 0; j < data.length; j += 64) {
      await this.control.sendFeatureReport(0, data.subarray(j, j + 64));
      await pause(35);
    }
    await pause(50);
    await this.command(2);
    if (finish) await this.command(240);
  }
  async lighting(s, frame = null) {
    const mode = lightPacket(s, this.aa, !!frame),
      table = frame && staticMap(frame, this.aa);
    if (this.aa) {
      if (table) await this.aaIO(0x24, table);
      await this.aaIO(0x23, mode.slice(0, 16));
    } else if (this.wireless) {
      await this.radio(5, mode.slice(0, 16));
      if (table) {
        await pause(500);
        for (let i = 0; i < table.length; i += 28) {
          await this.radio(0x14, table.slice(i, i + 28), i / 28);
          await pause(28);
        }
      }
    } else {
      await this.write(0x13, mode);
      if (table) {
        await pause(500);
        await this.write(0x23, table);
      }
    }
  }
  beginLive() {
    this.misses = 0;
    this.commitMisses = 0;
    this.slowLive = false;
    this.stableFrames = 0;
    this.liveCount = 0;
    this.liveFPS = null;
    this.liveDrops = 0;
    this.lastReply = '';
  }
  // Only a matching status 01 releases the next phase. Poll the mailbox
  // again for an unstamped request, stale response, or short busy period.
  async liveControl(op, waitMs) {
    const d = this.control;
    await d.sendFeatureReport(0, header(op, op === 32 ? 8 : 0));
    let sawBusy = false;
    for (const delay of [waitMs, 6, 12, 18]) {
      await liveWait(delay);
      const r = asBytes(await d.receiveFeatureReport(0));
      this.lastReply =
        (op === 32 ? 'start' : 'commit') +
        ' / ' +
        Array.from(r.subarray(0, 6), (n) => n.toString(16).padStart(2, '0'))
          .join(' ')
          .toUpperCase();
      if (r.length < 4 || r[0] !== 4 || r[1] !== op) continue;
      if (r[3] === 1) return true;
      if (r[3] === 255) {
        if (sawBusy) break;
        sawBusy = true;
      }
    }
    return false;
  }
  async liveUSB(frame) {
    if (this.misses === undefined) this.beginLive();
    const slow = this.misses > 0 || this.slowLive;
    const waitMs = slow ? 12 : 5;
    await liveWait(waitMs);
    let ready = await this.liveControl(32, waitMs);
    if (!ready && this.lastReply.startsWith('start / 04 20 00 FF')) {
      await liveWait(12);
      ready = await this.liveControl(32, waitMs);
    }
    if (ready) {
      const map = liveMap(frame, false, this.indexedLive);
      for (let at = 0; at < 512; at += 64) {
        await this.control.sendFeatureReport(0, map.slice(at, at + 64));
        await liveWait(slow ? 5 : 2);
      }
      if (await this.liveControl(2, waitMs)) {
        // A burst of missed replies should not slow every subsequent frame.
        // Keep the fallback layout, but retry normal pacing after a clean run.
        if (this.misses) {
          if (this.misses >= 2) this.slowLive = true;
          this.stableFrames = 0;
        } else if (this.slowLive && ++this.stableFrames >= 30) this.slowLive = false;
        this.misses = this.commitMisses = 0;
        this.liveCount++;
        return true;
      }
      // Change only the volatile layout after repeated commit failures.
      // Never use command 23 (nonvolatile storage) to animate a keyboard.
      if (++this.commitMisses === 2) this.indexedLive = !this.indexedLive;
    }
    this.liveDrops++;
    this.misses++;
    if (this.misses >= 7) {
      throw new Error(
        'Live lighting stopped after 7 missed frames (' +
          this.desc +
          ' · ' +
          this.lastReply +
          '). Close other RGB apps, reconnect the USB cable and retry.',
      );
    }
    return false;
  }
  async stream(frame) {
    need(this.supportsLive, 'Use a USB cable for live effects on this receiver.');
    if (this.aa && this.wireless) {
      const a = packet(keys.length * 2);
      keys.forEach((k, i) => {
        const [r, g, b] = frame[k.id],
          v = ((r & 248) << 8) | ((g & 252) << 3) | (b >> 3);
        a.set([v >> 8, v], i * 2);
      });
      return this.aaIO(60, a);
    }
    if (this.aa) return this.aaIO(50, liveMap(frame, true));
    return this.liveUSB(frame);
  }
  async remap(s, layer) {
    const fn = layer === 'fn',
      map = s[layer],
      hasMacro = Object.values(map).some((r) => r[0] === 6);
    need(!hasMacro || !this.wireless, 'Connect by USB to install macros.');
    for (const r of Object.values(map))
      if (r[0] === 6) need(s.macros[r[1]]?.steps.length, 'A mapped macro has no steps.');
    let defaults;
    if (this.aa) {
      defaults = await this.aaIO(fn ? 28 : 31, 512);
      need(fn || defaults.some((v) => v !== 0), 'No factory layout returned. Remap cancelled.');
    }
    const table = layerTable(map, layer, this.aa, defaults);
    if (hasMacro) {
      const block = macroBank(s.macros, this.aa);
      if (this.aa) {
        need(block.length <= (b16(this.info, 2) || 512), 'Macro memory is full.');
        await this.aaIO(37, block.slice(0, 400), 0, false);
        await this.aaIO(37, block.slice(400), 400);
      } else await this.write(21, block, 0, false);
    }
    if (this.aa) return this.aaIO(fn ? 38 : 34, table);
    if (this.wireless) {
      for (const k of keys)
        if (!locked(k.id, layer)) {
          await this.radio(fn ? 13 : 3, table.slice(k.id * 4, k.id * 4 + 4), k.id);
          await pause(22);
        }
      return;
    }
    return this.write(fn ? 39 : 17, table);
  }
  async settings(s) {
    if (this.aa) {
      const data = await this.aaIO(17, 56);
      data[1] = (data[1] & 248) | Number(s.win) | (s.tab ? 2 : 0) | (s.f4 ? 4 : 0);
      data[3] = s.sleep === 3 ? 5 : s.sleep;
      data[4] = s.delay;
      return this.aaIO(33, data);
    }
    // FF13 800A and 8009 captures disagree on the two outer lock offsets.
    const winFirst = this.pid === 0x800a;
    const data = trailer(
      packet(64, [
        0,
        1,
        +(winFirst ? s.win : s.tab),
        +s.f4,
        +(winFirst ? s.tab : s.win),
        0,
        s.sleep,
        0,
        s.delay,
      ]),
    );
    if (this.wireless) return this.radio(7, trailer(data.slice(0, 16)));
    return this.write(23, data, 1, false);
  }
  async clock() {
    const t = new Date(),
      dt = [
        t.getFullYear() % 100,
        t.getMonth() + 1,
        t.getDate(),
        t.getHours(),
        t.getMinutes(),
        t.getSeconds(),
      ];
    if (this.aa) return this.aaIO(52, packet(24, [90, 1, 90, ...dt, t.getDay()]));
    const data = trailer(packet(64, [0, 1, 90, ...dt, 0, t.getDay()]));
    if (this.wireless) return this.radio(12, trailer(data.slice(0, 16)));
    return this.write(40, data, 0, false);
  }
  async upload(frames, progress) {
    need(this.screen && !this.wireless, 'A USB connection with a compatible screen interface is required.');
    need(frames.length > 0 && frames.length <= this.limit, 'Too many display frames.');
    const data = tftBytes(frames, this.aa),
      n = data.length / 4096,
      d = this.screen;
    if (!d.opened) await d.open();
    if (!this.aa) {
      await this.command(24);
      await this.command(114, n, 1);
    }
    for (let i = 0; i < n; i++) {
      const part = data.subarray(i * 4096, (i + 1) * 4096);
      if (this.aa) {
        const wire = packet(4104, [170, 80, i, i >> 8, n, n >> 8, 80, 6]);
        wire.set(part, 8);
        await exchange(d, wire, (a) => a[0] === 85 && a[1] === 65, 4000);
      } else {
        await d.sendReport(0, part);
        await pause(160);
      }
      progress(i + 1, n);
    }
    if (!this.aa) await this.command(2);
  }
}
function tftBytes(frames, aa) {
  const out = packet((frames.length * 8 + 1) * 4096).fill(255);
  if (aa) out.fill(0, 256 + frames.length * 32768);
  out[0] = frames.length;
  frames.forEach(({ pixels, ms }, i) => {
    need(pixels.length === 32768, 'Invalid screen frame.');
    out[1 + i] = aa && i === frames.length - 1 ? 0 : clamp(Math.round(ms / 2), 1, 255);
    out.set(pixels, 256 + i * 32768);
  });
  return out;
}
