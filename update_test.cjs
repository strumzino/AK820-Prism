const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { selectUpdate, checkLatest, download } = require('./src/update.cjs');

const body = Buffer.from('simulated portable archive');
const digest = 'sha256:' + createHash('sha256').update(body).digest('hex');
const asset = { name: 'Prism.zip', size: body.length, digest };
const release = { tag_name: 'v1.10.0', assets: [asset] };

test('only newer stable versions from this repository qualify', () => {
  assert.equal(selectUpdate('1.9.0', release).url,
    'https://github.com/strumzino/AK820-Prism/releases/download/v1.10.0/Prism.zip');
  assert.equal(selectUpdate('1.9.0', { ...release, tag_name: '1.9.1' }).version, '1.9.1');
  for (const current of ['1.10.0', '1.10.1', '2.0.0']) assert.equal(selectUpdate(current, release), null);
  for (const changes of [{ draft: true }, { prerelease: true }, { tag_name: '2.0.0-beta' },
    { tag_name: '../v2.0.0' }]) assert.equal(selectUpdate('1.0.0', { ...release, ...changes }), null);
  for (const assets of [[], [{ ...asset, name: 'other.zip' }], [{ ...asset, digest: null }],
    [{ ...asset, size: 1024 ** 3 }]]) {
    assert.throws(() => selectUpdate('1.0.0', { ...release, assets }), /verifiable/);
  }
});

test('one latest release check, HTTP failures and no releases', async (t) => {
  const request = t.mock.method(global, 'fetch', async () => Response.json(release));
  assert.equal((await checkLatest('1.9.0')).version, '1.10.0');
  assert.equal(request.mock.callCount(), 1);
  assert.equal(request.mock.calls[0].arguments[0],
    'https://api.github.com/repos/strumzino/AK820-Prism/releases/latest');
  request.mock.mockImplementation(async () => new Response('', { status: 404 }));
  assert.equal(await checkLatest('1.9.0'), null);
  request.mock.mockImplementation(async () => new Response('', { status: 403 }));
  await assert.rejects(checkLatest('1.9.0'), /403/);
});

test('downloads only the expected GitHub asset and verifies size and digest', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prism-download-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const update = selectUpdate('1.9.0', release);
  const location = 'https://release-assets.githubusercontent.com/example';
  const request = t.mock.method(global, 'fetch', async (url) =>
    url === update.url ? Response.redirect(location) : new Response(body));
  const file = path.join(dir, 'verified');
  await download(update, file);
  assert.deepEqual(await fs.readFile(file), body);
  assert.equal(request.mock.calls[1].arguments[0].href, location);
  await assert.rejects(download({ ...update, size: body.length - 1 }, path.join(dir, 'long')), /exceeds/);
  await assert.rejects(download({ ...update, size: body.length + 1 }, path.join(dir, 'short')), /verification/);
  await assert.rejects(download({ ...update, hash: '0'.repeat(64) }, path.join(dir, 'corrupt')), /verification/);
  request.mock.mockImplementation(async () => Response.redirect('https://example.org/Prism.zip'));
  await assert.rejects(download(update, path.join(dir, 'redirect')), /host/);
});
