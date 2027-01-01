const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');

test('Cache isoliert Profil, Server und Speicherbank', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-cache-'));
  const vscode = {};
  const compiled = esbuild.buildSync({
    entryPoints: ['src/cache/CacheService.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['vscode']
  }).outputFiles[0].text;
  const loaded = new Module('nexmemory-cache-test', module);
  const originalLoad = Module._load;
  Module._load = function (name, ...args) {
    return name === 'vscode' ? vscode : originalLoad.call(this, name, ...args);
  };
  try {
    loaded._compile(compiled, 'nexmemory-cache-test.js');
  } finally {
    Module._load = originalLoad;
  }

  const context = { globalStorageUri: { fsPath: root } };
  const cache = new loaded.exports.CacheService(context);
  await cache.set('home', 'HTTP://HomeLab:8888/', 'global', 'missions', { retain_mission: 'global' });
  await cache.set('home', 'http://homelab:8888', 'nexmemory', 'missions', { retain_mission: 'project' });
  await cache.set('work', 'http://homelab:8888', 'nexmemory', 'missions', { retain_mission: 'other profile' });

  assert.equal(cache.get('home', 'http://homelab:8888', 'global', 'missions').value.retain_mission, 'global');
  assert.equal(cache.get('home', 'http://homelab:8888', 'nexmemory', 'missions').value.retain_mission, 'project');
  assert.equal(cache.get('work', 'http://homelab:8888', 'nexmemory', 'missions').value.retain_mission, 'other profile');

  await cache.setDraft('home', 'http://homelab:8888', 'nexmemory', 'retain_mission', 'local draft');
  await cache.clearAll();
  assert.equal((await cache.getDraft('home', 'http://homelab:8888', 'nexmemory', 'retain_mission')).value, 'local draft');
  fs.rmSync(root, { recursive: true, force: true });
});
