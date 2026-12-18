# Prism for the AK820 Pro

Read **START HERE.txt** for use, device limitations, backup and recovery.
This unofficial build targets Windows 10 and 11 x64. The app is unsigned.
The controls are independently implemented against community protocol notes
and the published AJAZZ web driver's report formats. No vendor executable,
firmware, installer or device image is bundled.

## Local development

With Node 24 and npm installed, change to the src directory, run `npm install`
then `npm start`. Electron is pinned to 45.8.1. Development mode uses the
desktop shell. Only enable sign-in startup from a packaged Windows build.
The fonts, icon paths and license notices are already included.

## Build the portable Windows package

Start from the directory containing this README. Use a clean build directory.
The Windows package uses the official electron-v45.8.1-win32-x64.zip from
https://github.com/electron/electron/releases/tag/v45.8.1. Its SHA-256 is
79952d052efe63056a11e868b1261585222a2bad42591d92ee90e7c0e10d1178.

1. Extract that release into a directory called win. Use a clean copy of src without node_modules.
2. Run `npm install --ignore-scripts @electron/asar@4.3.4 resedit@3.1.1` at the root of this source tree.
3. Run `node stamp.mjs` to set the name, Windows icon and version on a new unsigned Prism.exe.
4. Run `npx asar pack src win/resources/app.asar`.
5. Distribute the contents of win together with START HERE.txt and the notices. Exclude the original electron.exe and resources/default_app.asar. Keep the Electron and Chromium licenses. The source and tests are independent of the distribution zip.

## Checks

Python 3, Playwright, Pillow and a Chromium binary are used for the tests.
Set CHROMIUM_PATH if Chromium is outside /usr/bin/chromium. From the source
root run `python test.py` and `python resume_test.py`. Both serve local files
through Playwright routing and inject fake.js into the test page. No physical
keyboard is used. The emulator verifies the requested transfers, payloads,
sizes, pacing order and rejection behaviour. It cannot establish what an
actual keyboard will save or display. A headless Linux Electron launch also
verified that the window loads with the sandboxed preload, desktop bridge
and WebHID API. No Windows runtime or hardware was available for testing.

## Design

- model.js defines physical positions, firmware indices and colour calculation.
- hid.js selects a transport using both ID and descriptors. It has separate lighting, keymap, system, clock and screen operations. The FF13 legacy path uses 64-byte feature reports. The AA protocol uses acknowledged output reports. Legacy FDFD uses checksummed 32-byte reports. PID 8009 or 800A can occur in either USB family. A matching 880D web layout is also allowed. Some protocol variants and ISO keys remain outside the supported layout.
- art.js stores the last imported original in IndexedDB and uses WebCodecs and Canvas for frame decoding, resizing and RGB565 conversion. No startup display or clock operations are scheduled. Legacy screen writes target slot 1 on the 4096-byte data endpoint only. A 4104-byte endpoint uses AA 50 framing with 55 41 acknowledgements.
- app.js owns the draft, profiles, input handling and exclusive device actions. Its live loop waits for one frame before starting the next. It never streams through persistent per-key writes.
- main.cjs and preload.cjs implement the desktop window, filtered HID chooser, optional audio input, tray, explicit startup settings and opt-in device resume. The renderer has no Node integration. The build contains no firmware updater.

## Protocol references

- https://github.com/igordev96/AJAZZ-AK820-Pro-Driver/blob/main/docs/01-protocol.md
- https://github.com/igordev96/AJAZZ-AK820-Pro-Driver/blob/main/docs/key-index-table.md
- https://github.com/hcristosm/ak820-linux/blob/main/docs/PROTOCOL.md
- https://github.com/deddroid/ak820-rs/blob/main/docs/PROTOCOL.md
- https://github.com/gha-projects/ak820-mac/blob/main/docs/PROTOCOL.md
- https://github.com/wsclx/ak820pro-modder/blob/main/docs/PROTOCOL.md
- https://github.com/fromagge/ak820-screen/blob/main/PROTOCOL.md
- https://ajazz.driveall.cn/ (public driver, layout-classic-DRD28tSm.js)

Third-party asset notices are in src/THIRD-PARTY.txt.
