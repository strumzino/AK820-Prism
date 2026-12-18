const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icon = (name, size = 17) =>
  name
    ? '<svg aria-hidden="true" width="' +
      size +
      '" height="' +
      size +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">' +
      icons[name] +
      '</svg>'
    : '';
const btn = (id, label, img = '', cls = '', tip = '', disabled = false) =>
  `<button data-do="${id}" class="${cls}" ${tip ? 'title="' + esc(tip) + '" aria-label="' + esc(tip) + '"' : ''} ${disabled ? 'disabled' : ''}>${icon(img)}${label}</button>`;
const sq = (id, img, tip, cls = 'flat small', off = false) => btn(id, '', img, 'square ' + cls, tip, off);
const options = (arr, val) =>
  arr
    .map(
      ([v, l]) =>
        `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`,
    )
    .join('');
const select = (name, arr, val, label = '', cls = '') =>
  `<select id="${name}" class="${cls}" aria-label="${esc(label || name)}">${options(arr, val)}</select>`;
const field = (name, text) => '<label class="field"><span>' + name + '</span>' + text + '</label>';
const check = (id, yes) => `<input id="${id}" type="checkbox" ${yes ? 'checked' : ''}>`;
const heading = (img, name) => '<h3>' + icon(img) + name + '</h3>';
const cell = (title, contents) => '<div class="cell">' + title + contents + '</div>';
const grid = (cells, style = '') => '<div class="grid ' + style + '">' + cells.join('') + '</div>';
const split = (a, b) => '<div class="split">' + a + b + '</div>';
const group = (items) => '<div class="row">' + items + '</div>';
const stack = (items, cls = '') => '<div class="stack ' + cls + '">' + items + '</div>';
const segments = (items) =>
  '<div class="seg">' +
  items.map(([key, label, on]) => btn(key, label, '', on ? 'active' : '')).join('') +
  '</div>';
const timing = (id, label, value, min, max, suffix = '%', img = '') =>
  `<label class="slider"><span class="label">${icon(img, 15)}${label}</span><input id="${id}" type="range" min="${min}" max="${max}" value="${value}" data-unit="${suffix}" style="--pct:${((value - min) * 100) / (max - min)}%"><output>${value + suffix}</output></label>`;
const picker = (hex) =>
  `<div class="hexbox"><input type="color" id="picker" value="${hex}" aria-label="Choose colour"><input type="text" maxlength="7" id="hex" value="${hex}" aria-label="Hex colour" spellcheck="false"></div>`;
const pages = {
  Lighting: 'sun',
  Display: 'monitor',
  Keymap: 'keyboard',
  Macros: 'command',
  Settings: 'settings',
};
const clone = structuredClone;
let tab = 'Lighting',
  board = null,
  busy = false,
  playing = true,
  clock = 0,
  prev = performance.now(),
  timer,
  live = null,
  loopTask = null,
  bands = null,
  audio = null;
let stop = 0,
  layer = 'base',
  sel = 39,
  mIndex = 0,
  painting = false,
  eraser = false,
  recording = false,
  lastKey = 0,
  autostart = false;
// Local drafts are independent of device commits and screen artwork.
let profiles = [{ name: 'Default', data: fresh() }],
  current = 0,
  dirty = false,
  s = fresh();
const loadJSON = (id) => {
  try {
    return JSON.parse(localStorage.getItem(id));
  } catch {
    return null;
  }
};
// Imported files cannot supply arbitrary USB reports.
function validProfile(p) {
  const invalid = 'Invalid Prism profile.';
  const test = (t) => need(t, invalid);
  const range = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;
  test(p && typeof p.name === 'string' && p.name.length && p.name.length <= 40 && p.data);
  const a = p.data;
  if (a.vibrance === undefined) a.vibrance = 100; // Prism 1.0 profiles
  test(
    ['live', 'paint', 'builtin'].includes(a.mode) &&
      effects.includes(a.effect) &&
      Array.isArray(a.palette) &&
      range(a.palette.length, 2, 8) &&
      a.palette.every(validColour),
  );
  test(validColour(a.colour) && validColour(a.brush));
  for (const name of ['rainbow', 'tab', 'win', 'f4']) test(typeof a[name] === 'boolean');
  for (const [name, min, max] of [
    ['dir', 0, 5],
    ['spread', 25, 200],
    ['speed', 1, 100],
    ['light', 0, 100],
    ['paintLevel', 0, 100],
    ['vibrance', 0, 150],
    ['builtin', 0, 19],
    ['bLevel', 1, 5],
    ['bSpeed', 1, 5],
    ['bDir', 0, 1],
    ['sleep', 0, 3],
    ['delay', 1, 5],
  ])
    test(range(a[name], min, max));
  test(Array.isArray(a.macros) && a.macros.length <= 30);
  for (const m of a.macros) {
    test(
      typeof m.name === 'string' && m.name.length <= 32 && Array.isArray(m.steps) && m.steps.length <= 100,
    );
    m.steps.forEach((step) =>
      test(
        range(step.mods, 0, 15) &&
          range(step.wait, 10, 5000) &&
          range(step.key, 4, 101) &&
          Object.hasOwn(keyChoices, step.key),
      ),
    );
  }
  for (const id of Object.keys(a.paint)) test(byId(id) && validColour(a.paint[id]));
  for (const l of ['base', 'fn'])
    for (const [id, r] of Object.entries(a[l])) {
      test(
        byId(id) &&
          !locked(+id, l) &&
          Array.isArray(r) &&
          r.length === 4 &&
          r.every((v) => range(v, 0, 255)),
      );
      test(
        (r[0] === 2 && r[3] === 0 && (Object.hasOwn(keyChoices, r[2]) || (!r[2] && r[1]))) ||
          (r[0] === 3 && r[3] === 0 && Object.values(media).includes(b16(r, 1))) ||
          (r[0] === 6 && r[1] < a.macros.length && r[2] === 0 && r[3] === 1) ||
          (r[0] === 5 && r[1] === 3 && !r[2] && !r[3]),
      );
    }
  return p;
}
try {
  const old = loadJSON('prism1');
  if (old && old.profiles.length) {
    const checked = old.profiles.map(validProfile);
    validProfile({ name: 'draft', data: old.s });
    if (checked[old.current]) {
      profiles = checked;
      current = old.current;
      s = old.s;
      dirty = old.dirty;
    }
  }
} catch {
  setTimeout(() => notify('Could not read previous profile. Using defaults.', true), 500);
}
function storeLocal(mark = true) {
  if (mark) dirty = true;
  try {
    localStorage.setItem('prism1', JSON.stringify({ profiles, current, s, dirty }));
  } catch {
    notify('Local storage unavailable. Export your profile before quitting.', true);
    return false;
  }
  const name = $('profileName');
  if (name) name.textContent = profiles[current].name + (dirty ? ' *' : '');
  return true;
}
function notify(text, error = false) {
  const el = $('message');
  el.textContent = text;
  el.hidden = false;
  el.className = error ? 'error' : '';
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), error ? 11000 : 4500);
}
$('message').onclick = () => ($('message').hidden = true);
function download(file, name) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(file);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const dialog = $('dialog');
let dismiss = null;
function popup(title, html, ok = 'OK', cancel = 'Cancel', danger = false) {
  if (dialog.open) dialog.close();
  dialog.innerHTML =
    '<h2>' +
    esc(title) +
    '</h2>' +
    html +
    group(
      (cancel ? btn('cancel', cancel, '', 'flat') : '') + btn('ok', ok, '', danger ? 'warn' : 'primary'),
    );
  dialog.showModal();
  return new Promise((resolve) => {
    dismiss = (answer) => {
      const value = $('prompt')?.value.trim();
      dialog.close();
      dismiss = null;
      resolve(answer ? (value ?? true) : false);
    };
  });
}
dialog.oncancel = (e) => {
  e.preventDefault();
  dismiss?.(false);
};
function ask(title, message, label = 'Apply', danger = false) {
  return popup(title, '<p>' + esc(message) + '</p>', label, 'Cancel', danger);
}
function inputBox(title, initial = '', max = 40) {
  const promise = popup(
    title,
    '<input aria-label="Name" id="prompt" type="text" value="' +
      esc(initial) +
      '" maxlength="' +
      max +
      '">',
    'Save',
  );
  $('prompt').select();
  return promise;
}
function lightweight() {
  return appInfo?.background && loadJSON('lightweight') !== false;
}
function canTransfer() {
  return !!(lightweight() && live && board && !board.aa && !board.wireless && s.effect !== 'Audio');
}
function connection() {
  window.prism?.keepLive?.(canTransfer());
  $('status').className = 'badge' + (board ? ' on' : '');
  $('status').textContent = board
    ? board.title + (board.battery > 0 && board.battery <= 100 ? ' · ' + board.battery + '%' : '')
    : 'Disconnected';
  $('link').innerHTML =
    (live ? btn('stop', 'Stop live', 'square', 'small warn') : '') +
    btn('connect', board ? 'Disconnect' : 'Connect', board ? 'unplug' : 'plug', board ? 'connected' : '');
}
function direction() {
  const radial = ['Orbit', 'Ripple'].includes(s.effect);
  const list = radial
    ? s.effect === 'Orbit'
      ? ['Clockwise', 'Counterclockwise']
      : ['Outward', 'Inward']
    : ['Right', 'Left', 'Down', 'Up', 'Down right', 'Up left'];
  const images = radial
    ? s.effect === 'Orbit'
      ? ['rotate-cw', 'rotate-ccw']
      : ['expand', 'shrink']
    : ['arrow-right', 'arrow-left', 'arrow-down', 'arrow-up', 'arrow-down-right', 'arrow-up-left'];
  return (
    '<div class="field"><span class="label">' +
    icon('move', 15) +
    'Direction</span><div class="dir">' +
    list.map((l, i) => sq('dir:' + i, images[i], l, s.dir === i ? 'active' : '')).join('') +
    '</div></div>'
  );
}
function presets() {
  return Object.entries(palettes).find(([_, p]) => p.join() === s.palette.join())?.[0] || 'Custom';
}
function palettePanel() {
  const head = split(
    heading('palette', 'Colour palette'),
    select(
      'preset',
      [['Custom', 'Custom'], ...Object.keys(palettes).map((name) => [name, name])],
      presets(),
      'Palette presets',
      'small',
    ),
  );
  const swatches = s.palette
    .map(
      (c, i) =>
        `<button class="swatch ${stop === i ? 'active' : ''}" style="--swatch:${c}" data-do="swatch:${i}" title="Colour ${i + 1} · ${c}" aria-label="Colour ${i + 1}"></button>`,
    )
    .join('');
  return cell(
    head,
    '<div class="gradient" style="background:linear-gradient(90deg,' +
      s.palette.join() +
      ')"></div><div class="stops">' +
      swatches +
      (s.palette.length < 8 ? sq('add', 'plus', 'Add colour', 'addColour') : '') +
      '</div>' +
      split(
        picker(s.palette[stop]),
        group(
          sq('left', 'chevron-left', 'Move left', 'small flat', !stop) +
            sq('right', 'chevron-right', 'Move right', 'small flat', stop === s.palette.length - 1) +
            sq('remove', 'trash-2', 'Remove colour', 'small flat', s.palette.length === 2),
        ),
      ),
  );
}
function vibranceSlider() {
  return (
    '<div title="Adjust the physical LEDs only. 0% uses original RGB. 100% uses a 2.2 response curve.">' +
    timing('vibrance', 'Vibrance', s.vibrance, 0, 150, '%', 'palette') +
    '</div>'
  );
}
const ff13 = () => board && !board.aa && !board.wireless;
const saveOnStart = () =>
  (ff13() ? loadJSON('saveFrameOnStart') : null) ?? (loadJSON('saveOnStart') !== false);
const fallbackName = () => ff13() ? 'frame' : builtins[onboardEffect(s).builtin];
function liveHint() {
  if (board && !board.supportsLive) return 'This receiver supports saved lighting. Switch to USB for live effects.';
  const mic = s.effect === 'Audio' ? 'Audio uses the default microphone. ' : '';
  if (canTransfer()) return 'Close or minimise to keep Live running. Use Quit Prism in the tray to stop.';
  if (live)
    return mic + (live.fallback
      ? 'Saved ' + (live.fallback.frame ? 'a still frame' : builtins[live.fallback.builtin]) + ' for when Prism stops.'
      : 'Streaming while Prism runs. Your saved keyboard lighting is unchanged.');
  if (!saveOnStart()) return mic + 'Start live leaves the keyboard’s saved lighting unchanged.';
  if (ff13()) return mic + 'Start live replaces the keyboard’s per-key colours with a still frame of the preview.';
  const mode = onboardEffect(s);
  return mic + 'Start live replaces saved lighting with ' + builtins[mode.builtin] +
    (mode.builtin && mode.rainbow ? ' in the keyboard’s rainbow colours.' : '.');
}
function lighting() {
  const on = s.mode === 'live',
    paint = s.mode === 'paint';
  const left = segments([
    ['mode:live', 'Live effects', on],
    ['mode:builtin', 'Built-in', !on && !paint],
    ['mode:paint', 'Per-key', paint],
  ]);
  $('tools').innerHTML =
    left +
    group(
      on
        ? (!live && (!board || board.supportsLive)
            ? field('Save <span id="onboardName">' + fallbackName() + '</span> on start',
                check('saveOnStart', saveOnStart()))
            : '') +
            btn('freeze', 'Save frame', 'camera', '', 'Save this instant as static per-key lighting') +
            (live
              ? btn('stop', 'Stop live', 'square', 'warn')
              : btn(
                  'start',
                  'Start live',
                  'play',
                  'primary',
                  'Stream the current effect while Prism runs',
                  board && !board.supportsLive,
                ))
        : btn('applyLight', 'Save to keyboard', 'save', 'primary'),
    );
  let hint;
  if (on) {
    const im = ['waves', 'activity', 'orbit', 'radio', 'sparkles', 'audio-lines'];
    $('controls').innerHTML = grid([
      cell(
        heading('layers', 'Effect'),
        '<div class="tiles">' +
          effects.map((e, i) => btn('effect:' + i, e, im[i], e === s.effect ? 'active' : '')).join('') +
          '</div>',
      ),
      palettePanel(),
      cell(
        heading('sliders-horizontal', 'Controls'),
        stack(
          timing('light', 'Brightness', s.light, 0, 100, '%', 'sun') +
            vibranceSlider() +
            timing('speed', 'Speed', s.speed, 1, 100, '%', 'gauge') +
            timing('spread', 'Width', s.spread, 25, 200, '%', 'move-horizontal') +
            direction(),
          'tight',
        ),
      ),
    ]);
    hint = liveHint();
  } else if (paint) {
    $('controls').innerHTML = grid([
      cell(
        heading('paintbrush', 'Brush'),
        stack(
          split(picker(s.brush), btn('erase', 'Erase', 'eraser', eraser ? 'toggled' : '')) +
            '<div class="row wrap">' +
            [...palettes.Spectrum, '#FFFFFF', '#000000']
              .map(
                (c) =>
                  `<button class="swatch" data-do="brush:${c}" title="${c}" style="--swatch:${c}"></button>`,
              )
              .join('') +
            '</div>',
        ),
      ),
      cell(
        heading('keyboard', 'Paint keys'),
        stack(
          '<p>Click or drag across the preview to colour individual keys.</p>' +
            group(btn('fill', 'Fill all', 'paint-bucket') + btn('clearPaint', 'Clear', 'trash-2')),
        ),
      ),
      cell(
        heading('sliders-horizontal', 'Controls'),
        stack(
          timing('paintLevel', 'Brightness', s.paintLevel, 0, 100, '%', 'sun') +
            vibranceSlider() +
            '<p>Unpainted keys stay dark. Saving replaces the full colour map.</p>',
        ),
      ),
    ]);
    hint =
      'Vibrance adjusts physical LED colours. Use 0% for original RGB. Save to keyboard to apply changes.';
  } else {
    const mode = s.builtin,
      mono = ![0, 6, 8].includes(mode);
    $('controls').innerHTML = grid([
      cell(
        heading('layers', 'Keyboard effect'),
        stack(
          select(
            'builtin',
            builtins.map((n, i) => [i, n]),
            mode,
            'Built-in lighting effect',
          ) +
            (mode === 0
              ? '<p>Turn the backlight off.</p>'
              : mono
                ? field('Rainbow', check('rainbow', s.rainbow))
                : '<p>This mode uses the firmware’s own colours.</p>') +
            (mono && !s.rainbow ? picker(s.colour) : ''),
        ),
      ),
      cell(
        heading('sliders-horizontal', 'Controls'),
        mode === 0
          ? '<p>The display is unaffected.</p>'
          : stack(
              timing('bLevel', 'Brightness', s.bLevel, 1, 5, ' / 5', 'sun') +
                (mode > 1 ? timing('bSpeed', 'Speed', s.bSpeed, 1, 5, ' / 5', 'gauge') : '') +
                ([10, 11, 12, 16, 18].includes(mode)
                  ? field(
                      'Direction',
                      select(
                        'bDir',
                        mode === 10
                          ? [
                              [0, 'Down'],
                              [1, 'Up'],
                            ]
                          : [
                              [0, 'Right'],
                              [1, 'Left'],
                            ],
                        s.bDir,
                      ),
                    )
                  : ''),
              'tight',
            ),
      ),
      cell(
        heading('cpu', 'Onboard memory'),
        '<p>Built-in effects run on the keyboard after Prism quits. The preview approximates the firmware animation. Key-triggered effects respond to your typing on the keyboard.</p>',
      ),
    ]);
    hint = 'Save once, then close Prism. Built-in lighting is designed to work wirelessly.';
  }
  foot(hint);
}
function foot(text) {
  $('foot').innerHTML =
    '<span>' +
    icon('info', 15) +
    esc(text) +
    '</span>' +
    btn('help', 'Connection guide', 'circle-help', 'small flat');
}
function displayPanel() {
  $('tools').innerHTML =
    '<h2>Display</h2>' +
    group(
      btn('sync', 'Sync clock', 'clock-3') +
        btn(
          'upload',
          'Upload to screen',
          'upload',
          'primary',
          '',
          !art || artBusy || !!(board && !board.screen),
        ),
    );
  const title = art ? esc(art.file.name) : 'Sample preview';
  const status = art
    ? frames.length + ' / ' + art.count + ' frames · ' + (artStored ? 'Saved locally' : 'Session only')
    : 'Choose a GIF, PNG, JPEG or WebP.';
  $('controls').innerHTML = grid(
    [
      cell(
        heading('image', 'Artwork'),
        '<div class="artrow"><canvas id="big" width="128" height="128"></canvas>' +
          stack(
            '<strong class="filename">' +
              title +
              '</strong><small>' +
              esc(status) +
              '</small>' +
              btn('file', art ? 'Replace file' : 'Import artwork', 'folder-open', '', '', artBusy) +
              (art ? btn('exportGIF', 'Save original', 'download', 'small flat') : ''),
          ) +
          '</div>',
      ),
      cell(
        heading('monitor', '128 × 128 pixels'),
        stack(
          field(
            'Sizing',
            select(
              'fit',
              [
                ['cover', 'Crop to fill'],
                ['contain', 'Fit inside'],
              ],
              fit,
            ),
          ) +
            field(
              'Playback',
              select(
                'artSpeed',
                [
                  [50, '0.5×'],
                  [75, '0.75×'],
                  [100, '1×'],
                  [150, '1.5×'],
                  [200, '2×'],
                ],
                artSpeed,
              ),
            ) +
            '<p>Prism keeps your last file separately from lighting profiles. Opening the app and changing lights leave the screen alone.</p><small>Uploads need USB. Some firmware returns to the clock after a power or mode change. Use Fn + Delete to try switching pages, or upload the saved copy again.</small>',
        ),
      ),
    ],
    'equal',
  );
  foot(
    board && !board.screen
      ? 'Screen upload unavailable on this interface. Use a direct USB data cable.'
      : 'Clock sync can switch the screen away from your GIF. It never runs automatically.',
  );
}
const mods = ['Ctrl', 'Shift', 'Alt', 'Win'];
function modName(bits) {
  return mods.filter((_, i) => bits & (1 << i)).join(' + ');
}
function actionName(r) {
  if (!r) return 'Default';
  if (r[0] === 6) return s.macros[r[1]]?.name || 'Macro';
  if (r[0] === 5) return 'Disabled';
  if (r[0] === 3) return Object.keys(media).find((n) => media[n] === b16(r, 1));
  return (
    [modName(r[1]), keyChoices[r[2]]].filter(Boolean).join(' + ') ||
    keyChoices[224 + Math.log2(r[1])] ||
    'Modifier'
  );
}
function remapPanel() {
  const r = s[layer][sel],
    k = byId(sel);
  const choices = [
    ['default', 'Factory action'],
    ['disable', 'Disable'],
    ...s.macros.map((m, i) => ['m' + i, 'Macro · ' + m.name]),
    ...Object.entries(media).map(([n, v]) => ['a' + v, n]),
    ...Object.entries(keyChoices).map(([v, n]) => ['k' + v, n]),
  ];
  const target = !r
    ? 'default'
    : r[0] === 6
      ? 'm' + r[1]
      : r[0] === 3
        ? 'a' + b16(r, 1)
        : r[0] === 5
          ? 'disable'
          : 'k' + (r[2] || 224 + Math.log2(r[1]));
  $('tools').innerHTML =
    segments([
      ['layer:base', 'Main layer', layer === 'base'],
      ['layer:fn', 'Fn layer', layer === 'fn'],
    ]) +
    group(btn('clearKeys', 'Reset draft', 'undo-2') + btn('applyKeys', 'Apply layer', 'save', 'primary'));
  $('controls').innerHTML = grid([
    cell(
      heading('keyboard', 'Selected key'),
      stack(
        '<h2>' +
          esc((layer === 'fn' ? 'Fn + ' : '') + k.name) +
          '</h2><p>Select any available key in the preview.</p>',
      ),
    ),
    cell(
      heading('corner-down-right', 'Assignment'),
      stack(
        select('assignment', choices, target, 'Assign action') +
          (r?.[0] === 2 && r[2]
            ? '<div class="row wrap">' +
              mods
                .map((name, j) => btn('mod:' + j, name, '', 'small ' + (r[1] & (1 << j) ? 'toggled' : '')))
                .join('') +
              '</div>'
            : '') +
          '<small>Choose an action or use a macro from the Macros tab.</small>',
      ),
    ),
    cell(
      heading('list', 'Changes'),
      '<div class="stack tight" style="max-height:160px;overflow:auto">' +
        (Object.keys(s[layer])
          .map((id) =>
            btn('key:' + id, esc(byId(id).name) + ' → ' + esc(actionName(s[layer][id])), '', 'small'),
          )
          .join('') || '<p>Factory layout. Applying replaces this entire layer on your keyboard.</p>') +
        '</div>',
    ),
  ]);
  foot(
    'Local ANSI layout. Existing device mappings are not imported. Fn and firmware shortcuts are protected.',
  );
}
function macroPanel() {
  const m = s.macros[mIndex];
  $('tools').innerHTML =
    '<h2>Macros</h2>' +
    group(
      btn('newMacro', 'New macro', 'plus', '', '', recording) +
        btn('toMap', 'Assign a key', 'keyboard', 'primary', '', !m?.steps.length || recording),
    );
  $('controls').innerHTML = grid(
    [
      cell(
        heading('list', 'Library'),
        stack(
          s.macros
            .map((a, i) =>
              btn('macro:' + i, esc(a.name), 'command', i === mIndex ? 'toggled' : '', '', recording),
            )
            .join('') || '<p>Create a macro, record a sequence, then assign it in Keymap.</p>',
        ),
      ),
      cell(
        split(
          heading('command', m ? esc(m.name) : 'Sequence'),
          m
            ? group(
                sq('renameMacro', 'pencil', 'Rename macro', 'small flat', recording) +
                  sq('deleteMacro', 'trash-2', 'Delete macro', 'small flat', recording),
              )
            : '',
        ),
        m
          ? stack(
              group(
                btn(
                  'record',
                  recording ? 'Stop recording' : 'Record keys',
                  recording ? 'square' : 'circle',
                  recording ? 'warn' : '',
                ) + btn('clearSteps', 'Clear', 'undo-2', '', '', recording),
              ) +
                (recording
                  ? '<p>Press keys in this window. Esc stops recording. Avoid entering secrets.</p>'
                  : '<div class="macro">' +
                    select(
                      'addKey',
                      Object.entries(keyChoices).filter(([u]) => u < 224),
                      4,
                      'Key to add',
                      'small',
                    ) +
                    btn('append', 'Add step', 'plus', 'small') +
                    '</div>') +
                '<div style="max-height:250px;overflow:auto">' +
                m.steps
                  .map(
                    (a, i) =>
                      '<div class="entry"><span>' +
                      esc([modName(a.mods), keyChoices[a.key]].filter(Boolean).join(' + ')) +
                      '</span><div class="macro"><input type="number" aria-label="Delay after step ' +
                      (i + 1) +
                      '" min="10" max="5000" id="wait' +
                      i +
                      '" value="' +
                      a.wait +
                      '"> ms' +
                      sq('delStep:' + i, 'x', 'Remove step', 'small flat', recording) +
                      '</div></div>',
                  )
                  .join('') +
                '</div>',
            )
          : '<p>Each step taps a key or shortcut, then waits for the selected delay. Macros run once for each press.</p>',
      ),
    ],
    'two',
  );
  foot('Apply a layer with a macro assigned over USB to replace the keyboard’s macro bank.');
}
function liveStats() {
  if (!previewVisible()) return;
  const el = $('liveStats');
  if (el && board)
    el.textContent = board.lastReply
      ? 'Live frames confirmed ' +
        board.liveCount +
        (board.liveFPS ? ' · ' + board.liveFPS + ' FPS' : '') +
        ' · missed ' +
        board.liveDrops +
        ' · ' +
        (board.indexedLive ? 'indexed' : 'packed') +
        ' · ' +
        board.lastReply
      : 'No live frames sent this session.';
}
let appInfo,
  availableUpdate = null,
  checkingUpdates = false,
  announceUpdate = false;
function showUpdateNotice() {
  if (announceUpdate && previewVisible()) {
    announceUpdate = false;
    notify('Prism ' + availableUpdate + ' is available. Open Settings to update.');
  }
}
async function checkUpdates(manual = false) {
  if (checkingUpdates) return;
  checkingUpdates = true;
  if (tab === 'Settings') render();
  try {
    availableUpdate = await window.prism.checkUpdates();
    announceUpdate = !!availableUpdate;
    if (availableUpdate) showUpdateNotice();
    else if (manual) notify('Prism is up to date.');
  } catch (error) {
    if (manual) warn(error);
  } finally {
    checkingUpdates = false;
    if (tab === 'Settings') render();
  }
}
async function installUpdate() {
  const version = availableUpdate;
  if (!version) return;
  if (live || loopTask) return notify('Stop live lighting before updating Prism.', true);
  const yes = await ask(
    'Update Prism to ' + version + '?',
    'Prism will download the Windows app from GitHub, verify it and restart. Your profiles and keyboard settings stay in place.',
    'Update and restart',
  );
  if (!yes || busy || live || loopTask) return;
  let ready = false;
  await exclusive(async () => {
    await window.prism.installUpdate(version);
    ready = true;
  }, 'Downloading and verifying Prism ' + version, false);
  if (ready) window.close();
}
function settingsPanel() {
  $('tools').innerHTML =
    '<h2>Settings</h2>' + btn('applySettings', 'Apply device settings', 'save', 'primary');
  const a = window.prism;
  $('controls').innerHTML = grid([
    cell(
      heading('sliders-horizontal', 'Device settings'),
      stack(
        field(
          'Sleep after',
          select(
            'sleep',
            [
              [0, 'Never'],
              [1, '1 minute'],
              [2, '5 minutes'],
              [3, '30 minutes'],
            ],
            s.sleep,
          ),
        ) +
          timing('delay', 'Response', s.delay, 1, 5, ' / 5') +
          field('Block Windows key', check('win', s.win)) +
          field('Block Alt + Tab', check('tab', s.tab)) +
          field('Block Alt + F4', check('f4', s.f4)) +
          '<small>These controls are sent together. Shortcut blocks vary by firmware. Alt shortcuts may be ignored over 2.4 GHz.</small>',
        'tight',
      ),
    ),
    cell(
      heading('power', 'Prism on Windows'),
      stack(
        a
          ? field('Start in tray at sign-in', check('startup', autostart)) +
              field('Resume last live effect', check('resume', !!loadJSON('resume'))) +
              '<p>To enable resume, connect and start a live effect first. Prism can restore it on this keyboard when the app starts or the cable is reconnected. Audio always needs a manual start.</p>' +
              (appInfo?.background ? field('Lightweight tray', check('lightweight', lightweight())) : '') +
              (lightweight()
                ? '<small>Close or minimise to keep USB FF13 Live effects running in a small tray app. Choose Quit Prism to stop. For Audio and other devices, minimise to keep streaming.</small>'
                : '<small>Minimise to the tray to keep streaming. Closing the window quits Prism.</small>') +
              (appInfo?.updatesEnabled
                ? availableUpdate
                  ? btn('installUpdate', 'Update to ' + esc(availableUpdate), 'download', 'primary')
                  : btn('checkUpdates', checkingUpdates ? 'Checking…' : 'Check for updates', '', '', '', checkingUpdates)
                : '')
          : '<p>Run Prism.exe for system tray and sign-in options.</p>',
      ),
    ),
    cell(
      heading('cpu', 'Connection'),
      stack(
        '<strong>' +
          (board ? board.desc : 'No device connected') +
          '</strong><p>' +
          (board
            ? 'Display upload ' +
              (board.screen ? 'available' : 'unavailable') +
              '. Live streaming ' +
              (board.supportsLive ? 'available' : 'unavailable') +
              '.'
            : 'Close the official AJAZZ app, then connect by USB or the 2.4 GHz receiver.') +
          '</p>' +
          (board && !board.aa && !board.wireless ? '<small id="liveStats"></small>' : '') +
          btn('help', 'Connection guide', 'circle-help') +
          '<small>Prism ' + esc(appInfo?.version || '') +
          ' · Independent software for the AK820 Pro. No firmware updates.</small>',
      ),
    ),
  ]);
  foot(
    'The displayed settings are your local draft. Applying them replaces the corresponding device settings.',
  );
}
const caps = {};
for (const k of keys) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.id = k.id;
  b.style.cssText = `left:${(100 * k.x) / 16.46}%;top:${(100 * k.y) / 6.44}%;width:${(100 * k.w) / 16.46}%;height:${100 / 6.44}%`;
  b.innerHTML =
    '<span class="cap">' +
    (k.id === 92 ? icon('grid-2x2', '1.32cqw') : k.id === 94 ? '' : esc(k.name)) +
    '</span>';
  b.setAttribute('aria-label', k.name);
  caps[k.id] = b;
  $('keys').appendChild(b);
}
function updateKeyboard() {
  for (const k of keys) {
    const keymap = tab === 'Keymap',
      paint = tab === 'Lighting' && s.mode === 'paint';
    const b = caps[k.id],
      mapped = keymap && s[layer][k.id];
    b.className =
      'key ' +
      (k.name.length > 3 ? 'smol ' : k.name.length > 1 ? 'word ' : '') +
      (keymap || paint ? 'edit ' : '') +
      (keymap && sel === k.id ? 'chosen ' : '') +
      (mapped ? 'marked' : '');
    b.disabled = keymap && locked(k.id, layer);
    b.tabIndex = paint || keymap ? 0 : -1;
    b.title = k.name + (mapped ? ' → ' + actionName(mapped) : '');
  }
}
function render() {
  $('nav').innerHTML = Object.entries(pages)
    .map(([page, img]) => btn('tab:' + page, page, img, page === tab ? 'active' : ''))
    .join('');
  connection();
  $('profilebar').innerHTML =
    '<button data-do="profiles">' +
    icon('layers', 16) +
    '<span id="profileName">' +
    esc(profiles[current].name) +
    (dirty ? ' *' : '') +
    '</span>' +
    icon('chevron-down', 14) +
    '</button>' +
    sq('save', 'save', 'Save profile locally', '');
  $('stage').hidden = !['Lighting', 'Keymap'].includes(tab);
  $('stageTools').innerHTML =
    tab === 'Lighting' && s.mode !== 'paint'
      ? sq('pause', playing ? 'pause' : 'play', playing ? 'Pause preview' : 'Play preview', '')
      : '';
  ({
    Lighting: lighting,
    Display: displayPanel,
    Keymap: remapPanel,
    Macros: macroPanel,
    Settings: settingsPanel,
  })[tab]();
  updateKeyboard();
  liveStats();
  refreshPreview();
}
function draw() {
  if ($('stage').hidden) return;
  const c = colours(s, clock, bands);
  for (const k of keys) {
    const value = tab === 'Keymap' ? (s[layer][k.id] ? '164 117 251' : '56 53 82') : c[k.id].join(' ');
    if (caps[k.id].dataset.rgb !== value) {
      caps[k.id].style.setProperty('--rgb', value);
      caps[k.id].dataset.rgb = value;
    }
  }
}
function now() {
  const next = performance.now();
  if (playing) clock += (next - prev) / 1000;
  prev = next;
  return clock;
}
let windowVisible = !window.prism?.onVisibility,
  backgroundRetry,
  previewRequest,
  artworkRequested = false;
function previewVisible() {
  return windowVisible && !document.hidden;
}
function refreshPreview() {
  cancelAnimationFrame(previewRequest);
  previewRequest = undefined;
  if (!previewVisible()) return;
  if (!artworkRequested) {
    artworkRequested = true;
    loadArt(null, true);
  }
  if (!live) prev = performance.now();
  draw();
  showArt();
  const lights =
    tab === 'Lighting' && playing && s.mode !== 'paint' &&
    !(s.mode === 'builtin' && s.builtin <= 1);
  const artwork = frames.length > 1 && (!$('stage').hidden || tab === 'Display');
  if (!lights && !artwork) return;

  // Sample animation time independently of USB acknowledgements. Limit the
  // cost of repainting all 81 keys to about 30 fps, synced to the display.
  let last = 0;
  function animate(time) {
    if (!previewVisible()) return;
    previewRequest = requestAnimationFrame(animate);
    if (time - last < 32) return;
    last = time;
    if (lights) {
      now();
      draw();
    }
    if (artwork) showArt();
  }
  previewRequest = requestAnimationFrame(animate);
}
function visibilityChanged() {
  refreshPreview();
  liveStats();
  showUpdateNotice();
}
document.addEventListener('visibilitychange', visibilityChanged);
window.prism?.onVisibility?.((visible) => {
  windowVisible = visible;
  if (visible) clearTimeout(backgroundRetry);
  visibilityChanged();
});
function warn(e) {
  notify(e?.message || String(e), true);
}
// Serialise user actions. A live frame must finish before a settings transfer.
async function exclusive(job, label = '', device = true) {
  if (busy) return;
  busy = true;
  document.querySelector('main').inert = true;
  document.querySelector('header').inert = true;
  if (label) {
    dialog.innerHTML =
      '<h2>' +
      esc(label) +
      '</h2><p id="progressText">' +
      (device ? 'Keep Prism open and the keyboard connected.' : 'Prism will restart when the update is ready.') +
      '</p><progress id="progress"></progress>';
    dialog.showModal();
  }
  try {
    if (device) await window.prism?.deviceActive?.(true);
    await job();
  } catch (e) {
    warn(e);
  } finally {
    if (label) dialog.close();
    busy = false;
    if (device && !live) window.prism?.deviceActive?.(false).catch(warn);
    document.querySelector('main').inert = false;
    document.querySelector('header').inert = false;
    render();
  }
}
function active() {
  if (!board) {
    notify('Click Connect first. Choose the AK820 Pro or its receiver.', true);
    return false;
  }
  return true;
}
const supportedDevice = (d) => d.vendorId === 0xc45 && deviceIDs.includes(d.productId);
let pendingLive;
// The tray is a running session, independent of the optional sign-in resume.
// Windows can report the display or receiver before the FF13 control interface.
async function openTrayDevice(auto) {
  const state = pendingLive;
  const light = clone(getLight(state.light));
  validProfile({ name: 'Live', data: { ...fresh(), ...light } });
  need(light.mode === 'live' && light.effect !== 'Audio', 'Cannot restore this effect.');
  let failure;
  for (const delay of auto ? [0, 150, 350, 700, 1200] : [0]) {
    if (delay) await pause(delay);
    let candidate;
    try {
      if (auto) await window.prism.detectedDevice(0);
      const devices = auto ? await navigator.hid.getDevices() :
        await navigator.hid.requestDevice({ filters: [{ vendorId: 0xc45, productId: state.pid }] });
      const list = devices.filter((d) => supportedDevice(d) && d.productId === state.pid);
      if (!list.length) continue;
      candidate = new Board(list);
      need(!candidate.aa && !candidate.wireless, 'Expected a USB FF13 keyboard.');
      if (auto) await window.prism.detectedDevice(candidate.pid);
      // Opening FF13 sends no reports. The helper keeps writing until this
      // handle is ready and the main process verifies the device identity.
      await candidate.open();
      const final = await window.prism.claimTray(candidate.pid);
      pendingLive = null;
      appInfo = { ...appInfo, trayState: final };
      board = candidate;
      if (!final?.active) {
        notify('The tray stream has stopped. Start Live to play again.');
        return;
      }
      s = { ...s, ...light };
      stop = 0;
      board.indexedLive = final.indexed;
      clock = state.clock + (state.playing ? Math.max(0, Date.now() - state.timestamp) / 1000 : 0);
      await startLive(null, state.playing);
      return;
    } catch (e) {
      if (!pendingLive) throw e;
      await candidate?.close();
      failure = e;
    }
  }
  throw failure || Error('Waiting for the USB keyboard used by the tray app. Reconnect its cable or choose Connect.');
}
async function connect(auto = false, skipResume = false) {
  if (busy || board) return;
  clearTimeout(reconnectTimer);
  await exclusive(async () => {
    need(navigator.hid, 'HID is unavailable. Open the Windows version of Prism.');
    if (pendingLive) return openTrayDevice(auto);
    if (auto) await window.prism.detectedDevice(0);
    const list = auto
      ? (await navigator.hid.getDevices()).filter(supportedDevice)
      : await navigator.hid.requestDevice({
          filters: deviceIDs.map((productId) => ({ vendorId: 0xc45, productId })),
        });
    if (!list.length) {
      if (!auto)
        notify('No keyboard selected. Check USB or 2.4 GHz mode and close the official software.', true);
      return;
    }
    if (auto && new Set(list.map((d) => d.productId)).size > 1) {
      notify('Multiple devices detected. Click Connect to choose your keyboard or receiver.');
      return;
    }
    const candidate = new Board(list);
    const resumeAllowed = auto && (await window.prism.detectedDevice(candidate.pid));
    try {
      await candidate.open();
    } catch (e) {
      await candidate.close();
      throw e;
    }
    board = candidate;
    if (art && frames.length !== Math.min(board.limit, art.count)) await loadArt(art.file);
    if (resumeAllowed && !skipResume) {
      const saved = loadJSON('resume');
      if (saved?.pid === board.pid && board.desc === saved.desc &&
          board.supportsLive && saved.data.effect !== 'Audio') {
        validProfile({ name: 'Live', data: saved.data });
        s = { ...s, ...getLight(saved.data) };
        stop = 0;
        clock = 0;
        await startLive();
      }
    } else if (!auto) notify('Connected via ' + board.title + '. Your display has been left alone.');
  });
}
function getLight(a) {
  return Object.fromEntries(
    ['mode', 'palette', 'effect', 'speed', 'light', 'dir', 'spread', 'vibrance'].map((k) => [k, a[k]]),
  );
}
function remember() {
  if (live && board && loadJSON('resume')?.pid === board.pid && s.effect !== 'Audio')
    localStorage.setItem(
      'resume',
      JSON.stringify({ pid: board.pid, desc: board.desc, data: { ...fresh(), ...getLight(s) } }),
    );
}
async function clearResume() {
  localStorage.removeItem('resume');
  if (window.prism) await window.prism.resume(0);
}
async function stopLive(clear = false, transferring = false) {
  const previous = loopTask;
  live = null;
  if (audio) {
    for (const t of audio.media.getTracks()) t.stop();
    audio.ctx.close().catch(() => {});
    audio = null;
    bands = null;
  }
  if (previous) {
    await previous;
    if (!transferring && board && !board.aa && !board.wireless) await pause(180);
  }
  loopTask = null;
  if (previous && !busy) window.prism?.deviceActive?.(false).catch(warn);
  if (clear && loadJSON('resume')) await clearResume();
  connection();
}
async function startLive(fallback = null, animate = true) {
  if (!active() || live) return;
  const b = board;
  need(b.supportsLive, 'Connect by USB to use live effects on this keyboard.');
  if (s.effect === 'Audio') {
    const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    try {
      const ctx = new AudioContext(),
        src = ctx.createMediaStreamSource(media),
        analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      src.connect(analyser);
      await ctx.resume();
      audio = { media, ctx, analyser };
      bands = new Uint8Array(analyser.frequencyBinCount);
    } catch (e) {
      media.getTracks().forEach((t) => t.stop());
      throw e;
    }
  }
  // Save once on manual Start, before any volatile frames. Returning from
  // the tray and automatic resumes never overwrite the per-key slot.
  try {
    need(b === board, 'Keyboard disconnected.');
    if (fallback) await b.lighting(fallback, fallback.frame);
    need(b === board, 'Keyboard disconnected.');
  } catch (error) {
    await stopLive();
    throw error;
  }
  const token = { fallback };
  b.beginLive();
  live = token;
  playing = animate;
  prev = performance.now();
  loopTask = (async () => {
    try {
      let sampleStart = prev, confirmed = 0;
      const framePeriod = b.wireless ? 65 : 50;
      while (live === token && board === b) {
        const begin = performance.now();
        if (audio) audio.analyser.getByteFrequencyData(bands);
        const ok = await b.stream(ledFrame(colours(s, now(), bands), s.vibrance));
        if (live !== token || board !== b) break;
        const end = performance.now();
        if (!b.aa && end - sampleStart >= 1000) {
          b.liveFPS = ((b.liveCount - confirmed) * 1000 / (end - sampleStart)).toFixed(1);
          confirmed = b.liveCount;
          sampleStart = end;
          liveStats();
        }
        if (ok === false) {
          const until = performance.now() + [0, 25, 60, 140, 290, 550, 1000][b.misses];
          while (live === token && board === b && performance.now() < until) await liveWait(20);
        } else await liveWait(Math.max(5, framePeriod - (end - begin)));
      }
    } catch (e) {
      if (live === token) {
        live = null;
        setTimeout(() => {
          stopLive().then(render);
          warn(e);
        }, 0);
      }
    }
  })();
  remember();
  render();
}
async function write(label, job, updateLight = false) {
  const b = board;
  if (!active()) return;
  const resumeAfter = live && !updateLight && s.effect !== 'Audio';
  await exclusive(async () => {
    await stopLive(updateLight);
    need(b === board, 'Keyboard disconnected.');
    await job(b);
    if (resumeAfter && board === b) await startLive();
    if (updateLight) {
      // A deliberately saved frame, paint layout or built-in mode should
      // survive subsequent Live sessions until the user opts in again.
      if (ff13()) localStorage.setItem('saveFrameOnStart', 'false');
      profiles[current].data = clone(s);
      dirty = false;
      storeLocal(false);
    }
    notify(b.wireless && !b.aa ? 'Sent to receiver. Check the keyboard to confirm.' : label + ' complete.');
  }, label);
}
function change() {
  storeLocal();
  remember();
  render();
}
function help() {
  return popup(
    'Connecting your AK820 Pro',
    '<p>Close AJAZZ software, including its tray icon. Switch the keyboard to USB for the widest support. Use a data cable and check the USB badge. If automatic detection fails, click Connect.</p><p>For 2.4 GHz, insert the receiver, choose 2.4G on the keyboard and press a key to wake it. Look for the 2.4 GHz badge or choose the receiver with Connect. Bluetooth does not expose the configuration channel.</p><p>Built-in and per-key lighting are saved on the keyboard. For a moving custom palette, start a live effect. Most receivers require a cable for this. Save frame stores a still version.</p><p>Prism sends no startup clock sync or display upload. A display change needs your confirmation in Display.</p>',
    'Got it',
    '',
  );
}
function chooseProfile() {
  popup(
    'Profiles',
    '<p>Saved on this computer. Loading a profile changes the editor only. Apply each section separately.</p><br>' +
      stack(
        profiles
          .map(
            (p, i) =>
              '<div class="row">' +
              btn('choose:' + i, esc(p.name), i === current ? 'check' : 'layers', 'pick') +
              sq('drop:' + i, 'trash-2', 'Delete profile', 'small flat', profiles.length === 1) +
              '</div>',
          )
          .join(''),
        'tight',
      ) +
      '<br>' +
      group(
        btn('new', 'Save as', 'plus', 'small') +
          btn('import', 'Import', 'upload', 'small') +
          btn('export', 'Export', 'download', 'small'),
      ),
    'Done',
    '',
  );
}
async function switchProfile(i) {
  if (
    dirty &&
    !(await ask(
      'Discard current draft?',
      'Save this draft locally first if you want to keep your edits.',
      'Discard',
      true,
    ))
  )
    return;
  await stopLive(true);
  current = i;
  s = clone(profiles[i].data);
  dirty = false;
  stop = 0;
  clock = 0;
  recording = false;
  mIndex = 0;
  storeLocal(false);
  render();
}
function mapAction(value) {
  const id = Number(value.slice(1));
  if (value === 'default') delete s[layer][sel];
  else if (value === 'disable') s[layer][sel] = [5, 3, 0, 0];
  else
    s[layer][sel] =
      value[0] === 'm' ? [6, id, 0, 1] : value[0] === 'a' ? [3, id & 255, id >> 8, 0] : keyReport(id);
}
function paintKey(id) {
  if (eraser) delete s.paint[id];
  else s.paint[id] = s.brush;
  storeLocal();
  draw();
}
$('keys').onpointerdown = (e) => {
  const id = e.target.dataset.id;
  if (!id || e.button !== 0) return;
  if (tab === 'Lighting' && s.mode === 'paint') {
    painting = true;
    paintKey(id);
  }
};
$('keys').onpointerover = (e) => {
  if (painting && e.buttons && e.target.dataset.id) paintKey(e.target.dataset.id);
};
window.addEventListener('pointerup', () => (painting = false));
$('keys').onclick = (e) => {
  const k = e.target.dataset.id;
  if (!k) return;
  if (tab === 'Keymap' && !locked(+k, layer)) {
    sel = +k;
    render();
  } else if (!e.detail && s.mode === 'paint') paintKey(k);
};
async function action(id) {
  const [a, b] = id.split(':'),
    i = Number(b);
  if (a === 'cancel' || a === 'ok') {
    dismiss?.(a === 'ok');
    return;
  }
  if (busy) return;
  if (dialog.open) dismiss?.(false);
  if (a !== 'record' && recording) {
    recording = false;
    render();
  }
  switch (a) {
    case 'checkUpdates':
      return checkUpdates(true);
    case 'installUpdate':
      return installUpdate();
    case 'tab':
      tab = b;
      render();
      return;
    case 'connect':
      if (!board) return connect();
      clearTimeout(reconnectTimer);
      return exclusive(async () => {
        const d = board;
        await stopLive();
        board = null;
        await d.close();
      });
    case 'profiles':
      chooseProfile();
      return;
    case 'save':
      profiles[current].data = clone(s);
      dirty = false;
      storeLocal(false);
      notify('Profile saved on this computer.');
      render();
      return;
    case 'new': {
      const name = await inputBox('Save profile as');
      if (!name) return;
      profiles.push({ name, data: clone(s) });
      current = profiles.length - 1;
      dirty = false;
      storeLocal(false);
      render();
      return;
    }
    case 'choose':
      return switchProfile(i);
    case 'drop':
      if (
        profiles.length > 1 &&
        (await ask(
          'Delete profile?',
          profiles[i].name + ' will be removed from this computer.',
          'Delete',
          true,
        ))
      ) {
        profiles.splice(i, 1);
        if (current === i) {
          current = 0;
          s = clone(profiles[0].data);
          dirty = false;
          stop = 0;
          mIndex = 0;
          await stopLive(true);
        } else if (current > i) current--;
        storeLocal(false);
        render();
      }
      return;
    case 'export':
      download(
        new Blob([JSON.stringify({ format: 'Prism1', name: profiles[current].name, data: s }, null, 2)], {
          type: 'application/json',
        }),
        'Prism-profile.json',
      );
      return;
    case 'import':
      $('load').click();
      return;
    case 'help':
      return help();
    case 'mode':
      if (s.mode !== b) {
        await stopLive(!!live);
        s.mode = b;
        clock = 0;
        playing = true;
      }
      break;
    case 'effect':
      if (live && (effects[i] === 'Audio' || s.effect === 'Audio')) await stopLive(true);
      s.effect = effects[i];
      if (['Ripple', 'Orbit'].includes(s.effect)) s.dir %= 2;
      clock = 0;
      break;
    case 'swatch':
      stop = i;
      render();
      return;
    case 'add':
      s.palette.push(colourHex(mix(s.palette.map(rgb), 1 - 0.5 / s.palette.length)));
      stop = s.palette.length - 1;
      break;
    case 'remove':
      s.palette.splice(stop, 1);
      stop = Math.max(0, stop - 1);
      break;
    case 'left':
    case 'right': {
      const j = stop + (a === 'left' ? -1 : 1);
      [s.palette[stop], s.palette[j]] = [s.palette[j], s.palette[stop]];
      stop = j;
      break;
    }
    case 'dir':
      s.dir = i;
      break;
    case 'pause':
      now();
      playing = !playing;
      render();
      return;
    case 'start': {
      if (!active() || live) return;
      const fallback = !saveOnStart() ? null : ff13()
        ? { frame: ledFrame(colours(s, clock, bands), s.vibrance) }
        : onboardEffect(s);
      await exclusive(() => startLive(fallback), fallback ? 'Saving ' + fallbackName() + ' to keyboard' : '');
      return;
    }
    case 'stop':
      await exclusive(() => stopLive(true));
      return;
    case 'freeze': {
      const frame = colours(s, clock, bands);
      const was = playing;
      playing = false;
      refreshPreview();
      const yes = board
        ? await ask(
            'Save this frame?',
            'This replaces your keyboard’s per-key colours with a still image of the preview. Live motion stops. The screen is untouched.',
            'Save to keyboard',
          )
        : await ask(
            'Capture this frame?',
            'Copy the current colours to the local Per-key editor. Connect later to save them to the keyboard.',
            'Capture',
          );
      playing = was;
      prev = performance.now();
      refreshPreview();
      if (!yes) return;
      const capture = () => {
        s.paint = Object.fromEntries(keys.map((k) => [k.id, colourHex(frame[k.id])]));
        s.mode = 'paint';
        s.paintLevel = 100;
      };
      if (!board) {
        capture();
        change();
        notify('Frame captured in Per-key. Connect to save it on the keyboard.');
        return;
      }
      await write(
        'Saving frame',
        async (d) => {
          await d.lighting(s, ledFrame(frame, s.vibrance));
          capture();
        },
        true,
      );
      return;
    }
    case 'applyLight':
      return write(
        'Saving lighting',
        (d) => d.lighting(s, s.mode === 'paint' ? ledFrame(colours(s, 0), s.vibrance) : null),
        true,
      );
    case 'brush':
      s.brush = b;
      eraser = false;
      break;
    case 'erase':
      eraser = !eraser;
      render();
      return;
    case 'fill':
      s.paint = Object.fromEntries(keys.map((k) => [k.id, s.brush]));
      break;
    case 'clearPaint':
      s.paint = {};
      break;
    case 'sync':
      if (
        active() &&
        (await ask(
          'Switch to the clock?',
          'Syncing time can hide your current GIF and show the clock instead. This only happens when you choose Sync clock.',
          'Sync clock',
        ))
      )
        await write('Clock sync', (d) => d.clock());
      return;
    case 'file':
      $('file').click();
      return;
    case 'exportGIF':
      download(art.file, art.file.name);
      return;
    case 'upload': {
      if (!active() || !board.screen || !art || artBusy) return;
      if (frames.length > board.limit) await loadArt(art.file);
      const uploadFrames = frames,
        uploadBoard = board;
      const text =
        'This replaces the screen artwork with ' +
        uploadFrames.length +
        ' frame' +
        (frames.length === 1 ? '' : 's') +
        '. Keep the keyboard plugged in until the upload finishes. Interrupting it can leave partial artwork and may require a power cycle. Some firmware loses the animation when you unplug.';
      if ((await ask('Replace screen artwork?', text, 'Upload', true)) && board === uploadBoard)
        await write('Screen upload', (d) =>
          d.upload(uploadFrames, (i, n) => {
            $('progress').value = i / n;
            $('progressText').textContent =
              'Sending block ' + i + ' of ' + n + '. Keep the USB cable connected.';
          }),
        );
      return;
    }
    case 'layer':
      layer = b;
      if (locked(sel, layer)) sel = 39;
      render();
      return;
    case 'key':
      sel = i;
      render();
      return;
    case 'mod':
      s[layer][sel][1] ^= 1 << i;
      break;
    case 'clearKeys':
      if (
        await ask(
          'Reset this draft?',
          'Clear this layer’s assignments in the editor. The keyboard only changes after Apply layer.',
          'Reset draft',
        )
      )
        s[layer] = {};
      else return;
      break;
    case 'applyKeys': {
      const macro = Object.values(s[layer]).some((r) => r[0] === 6);
      if (
        active() &&
        (await ask(
          'Replace the ' + (layer === 'fn' ? 'Fn' : 'main') + ' layer?',
          'This overwrites the full ANSI layer, including mappings made outside Prism.' +
            (macro ? ' It also replaces the entire onboard macro bank, shared by both layers.' : '') +
            ' Only proceed if you have a backup of any custom assignments.',
          'Apply layer',
          true,
        ))
      )
        await write('Keymap transfer', (d) => d.remap(s, layer));
      return;
    }
    case 'newMacro': {
      need(s.macros.length < 30, 'The macro library is full.');
      const name = await inputBox('New macro', 'Macro ' + (s.macros.length + 1), 32);
      if (!name) return;
      mIndex = s.macros.push({ name, steps: [] }) - 1;
      break;
    }
    case 'renameMacro': {
      const name = await inputBox('Rename macro', s.macros[mIndex].name, 32);
      if (!name) return;
      s.macros[mIndex].name = name;
      break;
    }
    case 'deleteMacro':
      if (
        !(await ask('Delete macro?', 'Remove this draft and any local assignments to it.', 'Delete', true))
      )
        return;
      for (const m of [s.base, s.fn])
        for (const [id, r] of Object.entries(m))
          if (r[0] === 6) {
            if (r[1] === mIndex) delete m[id];
            else if (r[1] > mIndex) r[1]--;
          }
      s.macros.splice(mIndex, 1);
      mIndex = 0;
      break;
    case 'toMap':
      tab = 'Keymap';
      render();
      notify('Select a key, choose your macro in Assignment, then apply the layer.');
      return;
    case 'macro':
      mIndex = i;
      render();
      return;
    case 'record':
      recording = !recording;
      lastKey = 0;
      render();
      return;
    case 'append':
      need(s.macros[mIndex].steps.length < 100, '100 steps maximum.');
      s.macros[mIndex].steps.push({ key: +$('addKey').value, mods: 0, wait: 80 });
      break;
    case 'delStep':
      s.macros[mIndex].steps.splice(i, 1);
      break;
    case 'clearSteps':
      s.macros[mIndex].steps = [];
      break;
    case 'applySettings':
      if (
        active() &&
        (await ask(
          'Apply device settings?',
          'This writes sleep, response and shortcut locks as a group. Unchecked locks are switched off.',
          'Apply',
        ))
      )
        await write('Device settings', (d) => d.settings(s));
      return;
    default:
      return;
  }
  change();
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-do]');
  if (!a || a.disabled) return;
  action(a.dataset.do).catch(warn);
});
function setColour(c) {
  if (s.mode === 'live') {
    s.palette[stop] = c;
    document.querySelector('.gradient').style.background =
      'linear-gradient(90deg,' + s.palette.join() + ')';
    document.querySelector('.swatch.active').style.setProperty('--swatch', c);
    $('preset').value = presets();
    if (!live) foot(liveHint());
  } else if (s.mode === 'paint') {
    s.brush = c;
    eraser = false;
    document.querySelector('[data-do="erase"]').classList.remove('toggled');
  } else s.colour = c;
  $('picker').value = c;
  $('hex').value = c;
  draw();
  storeLocal();
  remember();
}
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.type === 'range') {
    // Preserve the current phase even after hours of Live streaming.
    if (el.id === 'speed') clock = now() * liveRate(s.speed) / liveRate(+el.value);
    s[el.id] = +el.value;
    if (el.id === 'light' && $('onboardName')) {
      $('onboardName').textContent = fallbackName();
      foot(liveHint());
    }
    el.style.setProperty('--pct', (100 * (el.value - el.min)) / (el.max - el.min) + '%');
    el.nextElementSibling.value = el.value + el.dataset.unit;
    draw();
    storeLocal();
    remember();
  } else if (el.id === 'picker') setColour(el.value.toUpperCase());
});
async function inputChange(el) {
  const id = el.id;
  if (id === 'lightweight') {
    localStorage.setItem(id, JSON.stringify(el.checked));
    render();
    return;
  }
  if (id === 'saveOnStart') {
    localStorage.setItem(ff13() ? 'saveFrameOnStart' : id, JSON.stringify(el.checked));
    foot(liveHint());
    return;
  }
  if (id === 'file' || id === 'load') {
    const file = el.files[0];
    el.value = '';
    if (!file) return;
    if (id === 'file') return loadArt(file);
    need(file.size < 1024 * 1024, 'Profile is too large.');
    const p = JSON.parse(await file.text());
    need(p.format === 'Prism1', 'Select a Prism profile.');
    validProfile(p);
    profiles.push({ name: p.name, data: p.data });
    storeLocal(false);
    await switchProfile(profiles.length - 1);
    return;
  }
  if (id === 'startup') {
    const target = el.checked;
    autostart = await window.prism.startup(target);
    if (autostart !== target)
      notify('Windows could not update startup. Check Startup apps in Windows Settings.', true);
    render();
    return;
  }
  if (id === 'resume') {
    if (el.checked) {
      if (!live || s.effect === 'Audio') {
        el.checked = false;
        notify('Start a non-audio live effect before enabling resume.', true);
        return;
      }
      await window.prism.resume(board.pid);
      localStorage.setItem('resume', JSON.stringify({ pid: board.pid }));
      remember();
    } else await clearResume();
    return;
  }
  if (id === 'fit' || id === 'artSpeed') {
    if (artBusy) return;
    if (id === 'fit') fit = el.value;
    else artSpeed = +el.value;
    if (art) await loadArt(art.file);
    return;
  }
  if (id === 'hex') {
    const hex = '#' + el.value.trim().replace(/^#/, '').toUpperCase();
    if (validColour(hex)) setColour(hex);
    else {
      el.value = $('picker').value.toUpperCase();
      notify('Enter a six-digit hex colour.', true);
    }
    return;
  }
  if (id === 'preset') {
    if (el.value === 'Custom') {
      el.value = presets();
      return;
    }
    s.palette = palettes[el.value].slice();
    stop = 0;
  } else if (['sleep', 'bDir', 'builtin'].includes(id)) s[id] = +el.value;
  else if (['tab', 'f4', 'win', 'rainbow'].includes(id)) s[id] = el.checked;
  else if (id === 'assignment') mapAction(el.value);
  else if (/^wait\d+$/.test(id))
    s.macros[mIndex].steps[+id.slice(4)].wait = clamp(Math.round(+el.value), 10, 5000);
  else return;
  change();
}
document.addEventListener('change', (e) => inputChange(e.target).catch(warn));
const specials = {
  Backspace: 42,
  Tab: 43,
  CapsLock: 57,
  ArrowLeft: 80,
  ArrowRight: 79,
  ArrowUp: 82,
  ArrowDown: 81,
  Space: 44,
  Enter: 40,
  Delete: 76,
  Backquote: 53,
  Minus: 45,
  Equal: 46,
  BracketLeft: 47,
  BracketRight: 48,
  Backslash: 49,
  Semicolon: 51,
  Quote: 52,
  Comma: 54,
  Period: 55,
  Slash: 56,
  PageUp: 75,
  PageDown: 78,
  Home: 74,
  End: 77,
  Insert: 73,
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && dialog.open && $('prompt')) {
    e.preventDefault();
    dismiss?.(true);
    return;
  }
  if (e.key === 'Enter' && e.target.id === 'hex') return e.target.blur();
  if (!recording || tab !== 'Macros' || busy || dialog.open) return;
  e.preventDefault();
  if (e.repeat) return;
  if (e.key === 'Escape') {
    recording = false;
    render();
    return;
  }
  const key = specials[e.code] || keys.find((k) => k.name === e.code.replace(/^(Key|Digit)/, ''))?.usage;
  if (!key || key > 101) return;
  const m = s.macros[mIndex],
    t = performance.now();
  if (m.steps.length >= 100) {
    recording = false;
    render();
    return;
  }
  if (lastKey) m.steps.at(-1).wait = clamp(Math.round(t - lastKey), 10, 5000);
  lastKey = t;
  m.steps.push({ key, mods: +e.ctrlKey + 2 * e.shiftKey + 4 * e.altKey + 8 * e.metaKey, wait: 80 });
  change();
});
window.addEventListener('blur', () => {
  if (recording) {
    recording = false;
    render();
  }
});
window.onbeforeunload = (e) => {
  if (busy) {
    e.preventDefault();
    e.returnValue = false;
  }
};
let reconnectTimer;
function scheduleDetection(device) {
  if (!window.prism?.detectedDevice || !supportedDevice(device)) return;
  // A single keyboard can expose several interfaces a short time apart.
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(async () => {
    await connect(true);
    if (!windowVisible && canTransfer()) toBackground().catch(warn);
  }, 900);
}
navigator.hid?.addEventListener('disconnect', async (e) => {
  if (board && (e.device === board.control || e.device === board.screen)) {
    const d = board;
    board = null;
    await stopLive();
    await d.close();
    render();
    notify('Keyboard disconnected. Reconnect before applying changes.', true);
  }
  if (!board) scheduleDetection(e.device);
});
$('keys').addEventListener('pointercancel', () => (painting = false));
navigator.hid?.addEventListener('connect', (e) => {
  if (!board) scheduleDetection(e.device);
});
// A hidden editor can exit only when its draft is safe and the native tray
// has confirmed the first frame. Never interrupt a write or a microphone.
async function toBackground() {
  await startupReady;
  clearTimeout(backgroundRetry);
  if (windowVisible || !lightweight() || pendingLive) return;
  // Minimise may arrive during the initial onboard save or artwork decode.
  // Let it finish before attempting to release the editor.
  if (busy || artBusy) {
    backgroundRetry = setTimeout(() => toBackground().catch(warn), 500);
    return;
  }
  if (dialog.open || (art && !artStored) ||
      recording || (live && !canTransfer()) || (!live && loadJSON('resume')) || !storeLocal(false)) return;
  await exclusive(async () => {
    const b = board, streaming = !!live;
    const state = { tab };
    try {
      if (streaming) {
        await stopLive(false, true);
        need(board === b, 'Keyboard disconnected.');
        await b.control.close();
        Object.assign(state, {
          pid: b.pid, light: getLight(s), indexed: !!b.indexedLive, playing,
          clock: now(), timestamp: Date.now(), resume: loadJSON('resume')?.pid === b.pid,
        });
      }
      await window.prism.background(state);
    } catch (error) {
      if (streaming && board === b) {
        await b.open();
        await startLive(null, playing);
      }
      throw error;
    }
  });
}
render();
const startupReady = (async () => {
  if (window.prism) {
    appInfo = await window.prism.appInfo?.();
    if (Object.hasOwn(pages, appInfo?.trayState?.tab)) tab = appInfo.trayState.tab;
    if (appInfo?.trayState?.active) pendingLive = appInfo.trayState;
    render();
  }
  if (navigator.hid && window.prism?.detectedDevice) await connect(true, appInfo?.trayState?.failed);
  if (appInfo?.trayState?.failed) notify('Background lighting stopped after missed frames. Check the cable.', true);
  if (appInfo?.updatesEnabled) checkUpdates();
  if (window.prism) {
    autostart = await window.prism.startup();
    if (tab === 'Settings') render();
  }
})().catch(warn);
window.prism?.onBackground?.(() => toBackground().catch(warn));
