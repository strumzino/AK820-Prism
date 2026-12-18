// Only the Windows main process can fetch releases. No renderer-supplied URLs or paths.
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { createWriteStream } = require('node:fs');

const repo = 'strumzino/AK820-Prism';
const latest = 'https://api.github.com/repos/' + repo + '/releases/latest';
const headers = { 'User-Agent': 'AK820-Prism-Updater' };

function selectUpdate(current, release) {
  const tag = release.tag_name;
  if (release.draft || release.prerelease || !/^v?\d+\.\d+\.\d+$/.test(tag)) return null;
  const version = tag.replace(/^v/, '');
  const installed = current.split('.').map(Number);
  const parts = version.split('.').map(Number);
  const index = parts.findIndex((n, i) => n !== installed[i]);
  if (index < 0 || parts[index] < installed[index]) return null;
  const asset = release.assets?.find((a) => a.name === 'Prism.zip');
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 300 * 1024 * 1024)
    throw Error('The release has no verifiable Prism.zip. Try again later.');
  return {
    version,
    url: 'https://github.com/' + repo + '/releases/download/' + tag + '/Prism.zip',
    hash: asset.digest.slice(7),
    size: asset.size,
  };
}

async function checkLatest(current) {
  const response = await fetch(latest, { headers, redirect: 'error', signal: AbortSignal.timeout(12000) });
  if (response.status === 404) return null;
  if (!response.ok) throw Error('GitHub update check failed (HTTP ' + response.status + ').');
  return selectUpdate(current, await response.json());
}

async function download(update, file) {
  const options = { headers, redirect: 'manual', signal: AbortSignal.timeout(300000) };
  let response = await fetch(update.url, options);
  if (response.status === 302) {
    const url = new URL(response.headers.get('location'));
    if (url.origin !== 'https://release-assets.githubusercontent.com')
      throw Error('Unexpected GitHub download host.');
    response = await fetch(url, options);
  }
  if (response.status !== 200) throw Error('GitHub download failed (HTTP ' + response.status + ').');
  let size = 0;
  const hash = createHash('sha256');
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      size += chunk.length;
      if (size > update.size) throw Error('Update exceeds the release size.');
      hash.update(chunk);
      yield chunk;
    }
  }, createWriteStream(file, { flags: 'wx' }));
  if (size !== update.size || hash.digest('hex') !== update.hash)
    throw Error('Update verification failed. The installed files were left alone.');
}

async function install(update) {
  // Stage on the same volume so replacements and rollbacks can use file moves.
  // Windows can launch Prism through an 8.3 alias such as RUNNER~1.
  const exe = await fs.realpath(process.execPath);
  const stage = await fs.mkdtemp(path.join(path.dirname(exe), '.prism-update-'));
  try {
    await download(update, path.join(stage, 'Prism.zip'));
    // Run the bundled helper verbatim from a writable location outside ASAR.
    const script = path.join(stage, 'install-update.ps1');
    await fs.copyFile(path.join(__dirname, 'install-update.ps1'), script);
    const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // Keep stdio connected until the helper has validated the ZIP. A detached
    // Windows console process can exit without delivering its ready signal.
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-File', script], {
      cwd: stage,
      env: { ...process.env, PRISM_PID: String(process.pid), PRISM_VERSION: update.version },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      let detail = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (data) => { detail = (detail + data).slice(0, 1024); });
      child.once('close', (code) => {
        reject(Error('Could not prepare the Windows update (' + code + '). ' + (detail || output).trim()));
      });
      child.stdout.setEncoding('utf8');
      let output = '';
      child.stdout.on('data', (data) => {
        output = (output + data).slice(-1024);
        if (output.trim() === 'READY') resolve();
      });
    });
    child.stdout.destroy();
    child.stderr.destroy();
    child.unref(); // Allow Prism to exit while the helper is waiting for it.
  } catch (e) {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

module.exports = { selectUpdate, checkLatest, download, install };
