from check import Path, open_app, sync_playwright

# Start with no hardware. Only relevant hotplug events should trigger enumeration.
init = Path('fake.js').read_text() + """
devices = [];
window.scans = 0;
hid.getDevices = async () => { scans++; return devices; };
window.plug = (type, device) => hid.dispatchEvent(Object.assign(new Event(type), { device }));
"""

with sync_playwright() as w:
    browser, page = open_app(w, init=init)
    page.set_default_timeout(6000)
    ev = page.evaluate
    def wait(condition):
        for _ in range(120):
            if ev(condition):
                return
            page.wait_for_timeout(50)
        raise AssertionError(condition)
    try:
        assert ev('!board && scans === 1 && !writes.length')
        ev("plug('connect', { vendorId: 1, productId: 1 })")
        page.wait_for_timeout(1100)
        assert ev('scans === 1')
        ev("sim('rf'); plug('connect', devices[0]); plug('connect', devices[0])")
        wait('!busy && board?.wireless')
        assert ev('scans === 2 && $("status").textContent.startsWith("2.4 GHz")')
        assert ev('writes.length === 2 && writes[0][2] === 2 && writes[1][2] === 32')
        print('PASS no idle polling, debounced receiver detection and battery query only')
        ev("const removed = board.control; sim('new'); plug('disconnect', removed); plug('connect', devices[0])")
        wait('!busy && board?.aa && !board.wireless')
        assert ev('scans === 3 && $("status").textContent.startsWith("USB")')
        assert ev('writes.length === 1 && writes[0][3] === 16')
        ev('action("connect")')
        page.wait_for_timeout(1100)
        assert ev('!board && scans === 3')
        print('PASS USB detection, identity read only and manual disconnect stays disconnected')
        ev("const usb = devices; sim('rf'); devices.push(...usb); plug('connect', devices[0])")
        wait('scans === 4 && !busy')
        assert ev('!board && !writes.length && $("message").textContent.includes("Multiple")')
        ev("sim('bad'); plug('connect', devices[0])")
        wait('scans === 5 && !busy')
        assert ev('!board && !writes.length && $("message").textContent.includes("Unrecognised")')
        print('PASS ambiguous devices and invalid descriptors cause no writes')
        ev("""() => {
          sim('old');
          localStorage.setItem('resume', JSON.stringify({ pid: 0x800a,
            desc: new Board(devices).desc, data: fresh() }));
          prism.detectedDevice = async () => false;
          plug('connect', devices[0]);
        }""")
        wait('scans === 6 && !busy && !!board')
        assert ev('!live && !writes.length')
        print('PASS an unapproved device with the same product ID cannot resume lighting')
    finally:
        browser.close()
