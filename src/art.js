// Local previews and device-ready pixel conversion. No HID operations here.
let art = null,
  frames = [],
  artBusy = false,
  fit = 'cover',
  artSpeed = 100,
  artStored = false,
  artTime = 0;
function demoArt() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'),
    sky = g.createLinearGradient(0, 0, 0, 64);
  ['#141647', '#773ecc', '#fb92bb', '#261842'].forEach((v, i) => sky.addColorStop(i / 3, v));
  g.fillStyle = sky;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#fff5bf';
  g.beginPath();
  g.arc(36, 26, 13, 0, Math.PI * 2);
  g.fill();
  for (let i = 0; i < 23; i++) g.fillRect((i * 73) % 64, (i * i * 7) % 24, 1, 1);
  for (let x = 0; x < 64; x++) {
    const y = Math.abs(x - 14) * 0.8;
    g.fillStyle = '#8c53eb';
    g.fillRect(x, Math.floor(22 + Math.min(y, Math.abs(x - 50) * 0.9) + Math.sin(x * 0.6) * 1.6), 1, 64);
    g.fillStyle = '#34308e';
    g.fillRect(x, Math.floor(28 + Math.abs(x - 6) * 0.32 + Math.sin(x * 0.5)), 1, 64);
    g.fillStyle = '#161a45';
    g.fillRect(x, Math.floor(27 + Math.abs(x - 58) * 0.54 + Math.sin(x * 0.4) * 2), 1, 64);
    g.fillStyle = '#14122d';
    g.fillRect(x, Math.floor(38 + x * 0.36 + Math.sin(x * 0.4)), 1, 64);
    if (x > 15 && x < 48) {
      g.fillStyle = '#e2a3fd';
      g.fillRect(x, Math.floor(57 + Math.sin(x * 0.42) * 2), 1, 1);
    }
  }
  return c;
}
const sample = demoArt(),
  thumb = document.createElement('canvas');
thumb.width = thumb.height = 128;
let priorFrame = null;
function showArt() {
  let frame = null;
  if (frames.length) {
    const total = frames.reduce((sum, f) => sum + f.ms, 0);
    let remaining = (performance.now() - artTime) % total;
    frame = frames.find((f) => (remaining -= f.ms) < 0) || frames[0];
  }
  if (
    frame === priorFrame &&
    !document.querySelector('#big:not([data-ready])') &&
    document.querySelector('#tft').dataset.ready
  )
    return;
  priorFrame = frame;
  if (frame) thumb.getContext('2d').putImageData(frame.image, 0, 0);
  for (const canvas of document.querySelectorAll('#tft,#big')) {
    canvas.dataset.ready = '1';
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(frame ? thumb : sample, 0, 0, 128, 128);
  }
}
function previewFrame(source, width, height, ms) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d', { willReadFrequently: true }),
    scale = (fit === 'cover' ? Math.max : Math.min)(128 / width, 128 / height);
  const w = width * scale,
    h = height * scale;
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, 128, 128);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, (128 - w) / 2, (128 - h) / 2, w, h);
  const image = ctx.getImageData(0, 0, 128, 128),
    p = image.data,
    pixels = new Uint8Array(32768);
  for (let i = 0; i < p.length; i += 4) {
    const value = ((p[i] & 248) << 8) | ((p[i + 1] & 252) << 3) | (p[i + 2] >> 3);
    pixels[i / 2] = value;
    pixels[i / 2 + 1] = value >> 8;
    p[i] &= 248;
    p[i + 1] &= 252;
    p[i + 2] &= 248;
  }
  return { image, pixels, ms: clamp(Math.round(ms / 2) * 2, 20, 510) };
}
async function decode(file, limit) {
  need(file.size > 0 && file.size <= 32 * 1024 * 1024, 'Choose an image or GIF under 32 MB.');
  const type =
    file.type ||
    { gif: 'image/gif', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[
      file.name.split('.').pop().toLowerCase()
    ];
  need(
    ['image/gif', 'image/png', 'image/jpeg', 'image/webp'].includes(type),
    'Choose a GIF, PNG, JPEG or WebP.',
  );
  const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type, preferAnimation: true });
  try {
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack.frameCount;
    need(count && count <= 1500, 'This animation is too long. Trim it to 1,500 source frames or less.');
    const retained = Math.min(count, limit),
      result = [];
    for (let j = 0; j < retained; j++) {
      const i = Math.floor((j * count) / retained);
      const { image } = await decoder.decode({ frameIndex: i });
      try {
        const w = image.displayWidth,
          h = image.displayHeight;
        need(w * h <= 20000000, 'Choose a smaller image.');
        const ms = ((image.duration || 100000) / 1000) * (count / retained) * (100 / artSpeed);
        result.push(previewFrame(image, w, h, ms));
      } finally {
        image.close();
      }
    }
    return { result, count };
  } finally {
    decoder.close();
  }
}
async function artDB(write) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('prism-screen', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('art');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('art', write ? 'readwrite' : 'readonly'),
        store = tx.objectStore('art');
      const request = write
        ? store.put({ file: art.file, fit, artSpeed }, 'current')
        : store.get('current');
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
async function loadArt(file, restore = false) {
  if (artBusy) return;
  artBusy = true;
  if (tab === 'Display') render();
  try {
    if (restore) {
      const saved = await artDB(false);
      if (!saved) return;
      file = saved.file;
      fit = saved.fit;
      artSpeed = saved.artSpeed;
    }
    const limit = board?.limit || 140;
    const { result, count } = await decode(file, limit);
    frames = result;
    art = { file, count };
    artTime = performance.now();
    artStored = restore;
    if (!restore) {
      try {
        await artDB(true);
        artStored = true;
      } catch {
        notify('Storage unavailable. This artwork is only available until you quit.', true);
      }
    }
  } catch (e) {
    notify('Could not load artwork. ' + e.message, true);
  } finally {
    artBusy = false;
    if (tab === 'Display') render();
    else refreshPreview();
  }
}
