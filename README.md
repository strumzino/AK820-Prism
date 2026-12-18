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
For high-resolution Live timing on Windows x64, also run `npm ci --ignore-scripts`
in the repository root to install the pinned Koffi module.

## Build the portable Windows package

On GitHub, select [Actions → Build Prism for Windows](https://github.com/strumzino/AK820-Prism/actions/workflows/build.yml)
and click **Run workflow**. Choose the branch and leave **Publish** unchecked
for a test build. Download **Prism.zip** from the run's Artifacts section,
extract the whole folder and launch **Prism.exe**.

To ship an update, first set a higher `major.minor.patch` version in
`src/package.json` on main. Run the workflow on main with **Publish** checked.
This creates a public release tagged with that version and attaches the same
tested ZIP. A build alone does not make an update available.

For a local Windows build, use Node 24, PowerShell 7, Visual Studio C++ x64
build tools and the Windows SDK in a clean checkout. Run
`npm ci --ignore-scripts` at the repository root, then `pwsh -File ./build.ps1`.
For a Linux cross-build, install Zig 0.13 and a native C++17 compiler, then
use `npm ci --ignore-scripts --os=win32 --cpu=x64` before running the script.
The script checks the official Windows x64 Electron download against a pinned
SHA-256, applies the version and icon, and packages the app and notices in
`Prism.zip`. Update the checksum in `build.ps1` when changing Electron.

## Lightweight tray on Windows

For USB FF13 keyboards (0C45:8009 and 0C45:800A), closing or minimising
while Flow, Pulse, Orbit, Ripple or Sparkle is playing starts a per-user
tray process. The editor finishes its current frame, releases the USB
interface and exits after the helper confirms a frame. When Prism reopens,
the helper keeps streaming while the editor looks for the matching FF13
interface, even if the display or a receiver appears first. Once the editor
has opened that interface and verified its identity, it takes over the
running effect without another onboard save or a manual reconnect. This
works independently of the sign-in resume setting.
Right-click the tray icon and choose **Quit Prism** to end the stream.
The effect still needs a running host. No firmware change, elevation or
Windows service registration is involved.

The portable build embeds `PrismLighting.exe` in the app archive. On demand,
Prism copies it into the user's Prism data folder and passes the lighting
settings through a pipe. The helper only sends volatile FF13 frames. It has
no microphone or network access. It sleeps between frames and waits for
device changes on disconnect when resume is enabled. When minimised without
a stream, the idle helper only handles tray events.

Audio and other transports keep the existing Electron streaming path when
minimised. The editor also stays resident when needed for a pending device
operation, unsaved artwork or reconnect. Turn off **Lightweight tray** in
Settings to keep the editor loaded and quit on close.

## App updates

The packaged Windows app checks this repository's latest stable release once
on startup. Settings also supports a manual check. After confirmation Prism
downloads `Prism.zip`, checks GitHub's asset size and SHA-256 digest, and
validates the executable's product and version. Windows PowerShell stages
the files beside Prism.exe, waits for Prism to quit, replaces the app files
and restarts it. It attempts to restore the previous files on a move or
launch failure. The update requires a writable folder. The digest relies on
GitHub and the release publisher. The executable is unsigned.

## Checks

Python 3, Playwright, Pillow and a Chromium binary are used for the tests.
Set CHROMIUM_PATH if Chromium is outside /usr/bin/chromium. From the source
root run `python test.py`, `python resume_test.py`, `python live_checks.py` and
`python detection_test.py`. These serve local files
through Playwright routing and inject fake.js into the test page. No physical
keyboard is used. The emulator verifies the requested transfers, payloads,
sizes, pacing order and rejection behaviour. It cannot establish what an
actual keyboard will save or display.

Run `electron tray_test.cjs` with Electron 45.8.1 to exercise the native
window lifecycle against the simulator. It delays hidden browser timers,
measures frame commits across minimize and restore, and checks idle traffic.
Run `node --test update_test.cjs`
for release selection and download verification. The Windows workflow also
runs `node windows_update_test.cjs` against a temporary copy of the build.
The build compares 240 native frames with Prism's JavaScript renderer and
checks FF13 packet ordering, retries and failure handling. To run these checks
on Linux, use `c++ -std=c++17 service/engine_test.cpp -o /tmp/prism-test` and
`node service_test.cjs /tmp/prism-test`. On Windows, `build.ps1 -TestTray` also
runs `windows_service_test.cjs` to exercise close, process exit, restore and
minimise with simulated USB, and logs the helper's memory and CPU use.

## Design

- model.js defines physical positions, firmware indices and colour calculation.
- hid.js selects a transport using both ID and descriptors. It has separate lighting, keymap, system, clock and screen operations. The FF13 legacy path uses 64-byte feature reports. The AA protocol uses acknowledged output reports. Legacy FDFD uses checksummed 32-byte reports. PID 8009 or 800A can occur in either USB family. A matching 880D web layout is also allowed. Some protocol variants and ISO keys remain outside the supported layout.
- art.js stores the last imported original in IndexedDB and uses WebCodecs and Canvas for frame decoding, resizing and RGB565 conversion. No startup display or clock operations are scheduled. Legacy screen writes target slot 1 on the 4096-byte data endpoint only. A 4104-byte endpoint uses AA 50 framing with 55 41 acknowledgements.
- app.js owns the draft, profiles, input handling and exclusive device actions. Its live loop waits for one frame before starting the next. It never streams through persistent per-key writes.
- On USB FF13, **Save frame on start** sends the corrected colours of all 81 keys to the per-key slot once before streaming. The mode and table must both be acknowledged. Explicitly saving lighting switches this option off so another Start leaves that lighting intact. Other transports keep the matching built-in mode option. Automatic resumes skip all saves.
- live-timer.cjs uses one-shot Windows high-resolution timers for Live packet spacing and falls back to main-process timers if unavailable. USB targets 20 FPS subject to device acknowledgements. The FF13 connection panel shows confirmed frames per second and missed frames.
- main.cjs and preload.cjs implement the desktop window, filtered HID access, optional audio input, tray, startup settings and opt-in live resume. The renderer has no Node integration. The build contains no firmware updater.
- Prism detects one supported USB keyboard or 2.4 GHz receiver at startup and on device changes. It checks report layouts before opening interfaces. Receivers can require a wake and battery query. AA boards require an identity read. Detection never saves settings. Only previously authorised live effects can resume automatically.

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
