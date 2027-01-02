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
  const concurrent = new loaded.exports.CacheService(context);
  const timestamp = new Date().toISOString();
  await Promise.all(Array.from({ length: 10 }, (_, i) => concurrent.setPendingRetain({
    operationId: `op-${i}`, profileId: 'home', server: 'http://homelab:8888',
    tenant: 'default', bankId: 'nexmemory', contentHash: `hash-${i}`,
    status: 'pending', createdAt: timestamp, updatedAt: timestamp
  })));
  const reloaded = new loaded.exports.CacheService(context);
  assert.equal((await reloaded.getPendingRetains('home', 'http://homelab:8888')).length, 10);
  await reloaded.updatePendingRetain('op-0', { status: 'completed' });
  assert.equal((await reloaded.stats()).pendingRetainCount, 9);
  const cacheFile = path.join(root, 'nexmemory-cache', 'cache-v1.json');
  fs.writeFileSync(cacheFile, '{broken');
  const corrupt = new loaded.exports.CacheService(context);
  await assert.rejects(corrupt.load(), /Cache konnte nicht geladen werden/);
  assert.equal(fs.readFileSync(cacheFile, 'utf8'), '{broken');
  fs.rmSync(root, { recursive: true, force: true });
});

test('Hook-Installierer stellt Agentenanweisung und Session-Kontext-Hook bereit', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-hooks-'));
  process.env.COPILOT_HOME = root;
  const compiled = esbuild.buildSync({
    entryPoints: ['src/hooks/HookInstaller.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs'
  }).outputFiles[0].text;
  const loaded = new Module('nexmemory-hook-test', module);
  const originalLoad = Module._load;
  Module._load = function (name, ...args) {
    return name === 'node:fs' ? fs : originalLoad.call(this, name, ...args);
  };
  try {
    loaded._compile(compiled, 'nexmemory-hook-test.js');
  } finally {
    Module._load = originalLoad;
  }
  const installer = new loaded.exports.HookInstaller();
  const result = installer.install('http://127.0.0.1:54321');
  const config = JSON.parse(fs.readFileSync(result.configPath, 'utf8'));
  assert.ok(config.hooks.sessionStart);
  assert.ok(config.hooks.userPromptSubmitted);
  assert.ok(config.hooks.preToolUse);
  assert.ok(config.hooks.postToolUse);
  assert.ok(fs.existsSync(result.instructionPath));
  assert.match(installer.readInstruction(), /Gedachtnis/);
  delete process.env.COPILOT_HOME;
  fs.rmSync(root, { recursive: true, force: true });
});
