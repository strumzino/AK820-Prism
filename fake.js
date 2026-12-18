// A minimal device emulator. It emulates framing, not the keyboard's firmware.
window.writes = [];
window.refuse = 0;
window.devices = [];
window.prism ??= {
  startup: async (v) => !!v,
  resume: async (v) => v,
  detectedDevice: async (pid) => !!pid,
};
class FakeDevice extends EventTarget {
  constructor(pid, page, n, feature = false) {
    super();
    this.vendorId = 3141;
    this.productId = pid;
    this.page = page;
    this.n = n;
    const report = { reportId: 0, items: [{ reportSize: 8, reportCount: n }] };
    this.collections = [
      {
        usagePage: page,
        usage: feature ? 1 : 97,
        children: [],
        [feature ? 'featureReports' : 'outputReports']: [report],
      },
    ];
  }
  async open() {
    this.opened = true;
  }
  async close() {
    this.opened = false;
  }
  track(id, p) {
    if (!this.opened || id !== 0 || p.length !== this.n) throw Error('Wrong size or handle');
    writes.push([this.page, p.length, ...p.slice(0, 26)]);
  }
  async sendFeatureReport(id, p) {
    this.track(id, p);
    this.prev = p.slice();
  }
  async receiveFeatureReport() {
    const r = this.prev.slice();
    r[3] = window.refuse === r[1] ? 255 : 1;
    return new DataView(r.buffer);
  }
  async sendReport(id, p) {
    this.track(id, p);
    const r = new Uint8Array(64);
    if (p[0] === 170) {
      r.set(p.slice(0, 8));
      r[0] = 85;
      if (p[1] === 80) r[1] = 65;
      if (p[1] === 16) {
        const pid = this.productId === 0xfefe ? 0x800a : this.productId;
        const info = new Uint8Array(48);
        info.set([64, 0, 0, 12, 69, 12, pid, pid >> 8, 22, 1]);
        info[16] = this.productId === 0xfefe ? 2 : 0;
        info[17] = 81;
        info[22] = 140;
        info[31] = 1;
        r.set(info.slice(p[3], p[3] + p[2]), 8);
      }
      if (p[1] === 31) r[8] = 2;
    } else if (this.page === 0xff60) {
      if ((p.slice(0, 31).reduce((a, b) => a + b, 0) & 255) !== p[31]) throw Error('checksum');
      r.set(p.slice(0, 3));
      r[3] = 75;
    } else return;
    const e = new Event('inputreport');
    e.reportId = 0;
    e.data = new DataView(r.buffer);
    this.dispatchEvent(e);
  }
}
window.sim = (kind) => {
  const dev = (...args) => new FakeDevice(...args);
  devices =
    kind === 'old'
      ? [dev(0x800a, 0xff13, 64, true), dev(0x800a, 0xff68, 4096)]
      : kind === 'rf'
        ? [dev(0xfdfd, 0xff60, 32)]
        : kind === 'rfAA'
          ? [dev(0xfefe, 0xff60, 64)]
          : kind === 'bad'
            ? [dev(0x800a, 0xff13, 63, true), dev(0x800a, 0xff68, 4096)]
            : [dev(0x800a, 0xff68, 64), dev(0x800a, 0xff67, 4104)];
  writes = [];
};
sim('old');
const hid = new EventTarget();
hid.requestDevice = async () => devices;
hid.getDevices = async () => devices;
Object.defineProperty(navigator, 'hid', { value: hid });
