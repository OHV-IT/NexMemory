const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { publishRelease } = require('../.github/scripts/publish-release.cjs');

const script = path.resolve('.github/scripts/release-notes.cjs');

test('release notes extract only the exact requested changelog section', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-release-'));
  try {
    fs.writeFileSync(path.join(dir, 'CHANGELOG.md'),
      '# Changelog\n\n## 1.2.30\n\nWrong\n\n## [1.2.3] - date\n\nCorrect\n\n## 1.2.2\n\nOlder\n');
    const result = spawnSync(process.execPath, [script, '1.2.3'], { cwd: dir });
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(fs.readFileSync(path.join(dir, 'release-notes.md'), 'utf8'), 'Correct\n');
    const missing = spawnSync(process.execPath, [script, '1.2.4'], { cwd: dir });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr.toString(), /Missing CHANGELOG/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function releaseHarness(t, initialAssets, releaseExists = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-assets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const name = 'nexmemory-1.2.3.vsix';
  const digest = data => createHash('sha256').update(data).digest('hex');
  const sum = data => `${digest(data)}  ${name}\n`;
  fs.writeFileSync(path.join(dir, name), 'built VSIX');
  fs.writeFileSync(path.join(dir, `${name}.sha256`), sum('built VSIX'));
  const remote = new Map(Object.entries(initialAssets));
  const calls = [];
  let apiCalls = 0;
  const gh = args => {
    calls.push(args);
    if (args[1] === 'create') {
      releaseExists = true;
    } else if (args[1] === 'upload') {
      const file = args[3];
      remote.set(path.basename(file), fs.readFileSync(file, 'utf8'));
    } else if (args[1] === 'download') {
      const dest = args[args.indexOf('--dir') + 1];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--pattern') {
          const asset = args[++i];
          assert.ok(remote.has(asset), `Missing mock asset ${asset}`);
          fs.writeFileSync(path.join(dest, asset), remote.get(asset));
        }
      }
    } else {
      assert.fail(`Unexpected gh command: ${args.join(' ')}`);
    }
  };
  const getRelease = async () => {
    apiCalls++;
    return releaseExists ? {
      assets: [...remote].map(([asset, data]) => ({ name: asset, state: 'uploaded', size: Buffer.byteLength(data) }))
    } : null;
  };
  return {
    dir, name, sum, remote, calls, getRelease, gh, getApiCalls: () => apiCalls,
    publish: () => publishRelease({ version: '1.2.3', tag: 'v1.2.3', getRelease, gh, artifactDir: dir })
  };
}

test('new release uploads VSIX and checksum directly and verifies assets through the API', async t => {
  const h = releaseHarness(t, {}, false);
  await h.publish();
  assert.equal(h.remote.get(h.name), 'built VSIX');
  assert.equal(h.remote.get(`${h.name}.sha256`), h.sum('built VSIX'));
  const uploads = h.calls.filter(args => args[1] === 'upload');
  assert.deepEqual(uploads.map(args => path.basename(args[3])), [h.name, `${h.name}.sha256`]);
  assert.ok(h.getApiCalls() >= 3);
  assert.ok(h.calls.some(args => args[1] === 'create' && !args.some(arg => arg.endsWith('.vsix'))));
});

test('existing release gains missing VSIX and an outdated checksum is replaced', async t => {
  const h = releaseHarness(t, { 'nexmemory-1.2.3.vsix.sha256': 'obsolete\n', 'notes.txt': 'keep' });
  await h.publish();
  assert.equal(h.remote.get(h.name), 'built VSIX');
  assert.equal(h.remote.get(`${h.name}.sha256`), h.sum('built VSIX'));
  assert.equal(h.remote.get('notes.txt'), 'keep');
  assert.ok(h.calls.some(args => args[1] === 'upload' && args.includes('--clobber') &&
    path.basename(args[3]) === `${h.name}.sha256`));
  assert.ok(!h.calls.some(args => args[1] === 'create'));
});

test('existing VSIX is preserved and its missing checksum reflects its actual contents', async t => {
  const h = releaseHarness(t, { 'nexmemory-1.2.3.vsix': 'previous VSIX' });
  await h.publish();
  assert.equal(h.remote.get(h.name), 'previous VSIX');
  assert.equal(h.remote.get(`${h.name}.sha256`), h.sum('previous VSIX'));
  assert.ok(!h.calls.some(args => args[1] === 'upload' && path.basename(args[3]) === h.name));
});

test('missing VSIX fails before any release or upload request', async t => {
  const h = releaseHarness(t, {}, false);
  fs.unlinkSync(path.join(h.dir, h.name));
  await assert.rejects(h.publish(), /Missing or empty VSIX/);
  assert.equal(h.getApiCalls(), 0);
  assert.deepEqual(h.calls, []);
});

test('invalid local checksum fails before any release or upload request', async t => {
  const h = releaseHarness(t, {}, false);
  fs.writeFileSync(path.join(h.dir, `${h.name}.sha256`), 'invalid\n');
  await assert.rejects(h.publish(), /Missing or incorrect SHA256/);
  assert.equal(h.getApiCalls(), 0);
  assert.deepEqual(h.calls, []);
});

test('missing uploaded asset reported by the API fails publication', async t => {
  const h = releaseHarness(t, {});
  let requests = 0;
  await assert.rejects(publishRelease({
    version: '1.2.3', tag: 'v1.2.3', artifactDir: h.dir, gh: h.gh,
    getRelease: async () => ++requests === 1 ? h.getRelease() : { assets: [] }
  }), /Release asset missing or incomplete/);
});
