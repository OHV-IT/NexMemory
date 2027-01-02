const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const esbuild = require('esbuild');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function loadService(root) {
  const compiled = esbuild.buildSync({
    entryPoints: ['src/projects/ProjectInitializationService.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['vscode']
  }).outputFiles[0].text;
  const loaded = new Module('nexmemory-init-service-test', module);
  const originalLoad = Module._load;
  Module._load = function (name, ...args) {
    if (name === 'vscode') return {
      RelativePattern: class RelativePattern { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
      FileType: { File: 1, SymbolicLink: 64 },
      workspace: {
        workspaceFolders: root ? [{ uri: { fsPath: root } }] : [],
        findFiles: async () => fs.readdirSync(root).map(name => ({ fsPath: path.join(root, name) })),
        fs: { stat: async uri => {
          const stat = fs.lstatSync(uri.fsPath);
          return { type: stat.isSymbolicLink() ? 64 : stat.isFile() ? 1 : 2, size: stat.size };
        } }
      }
    };
    return originalLoad.call(this, name, ...args);
  };
  try {
    loaded._compile(compiled, 'nexmemory-init-service-test.js');
  } finally {
    Module._load = originalLoad;
  }
  return loaded.exports.ProjectInitializationService;
}

test('Projektinitialisierung blockiert globale Speicherbank als Projektziel', async () => {
  const Service = loadService();
  const stored = {};
  const service = new Service({
    workspaceState: {
      get(key) { return stored[key]; },
      async update(key, value) { stored[key] = value; }
    }
  }, {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => 'analysis',
    retain: async () => ({ ok: true, operationId: 'op-1' }),
    recall: async () => ({ ok: true, data: {} })
  });
  const result = await service.start({
    projectName: 'NexMemory',
    bankId: 'global',
    model: 'VS Code Agent',
    intensity: 'standard',
    categories: [],
    excludePatterns: [],
    considerExisting: true,
    avoidDuplicates: true,
    architecture: true,
    database: true,
    gitHistory: true,
    openTasks: true,
    globalKnowledge: false,
    verifyStorage: true,
    savePersonalDefault: false
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(result.status, 'failed');
  assert.ok(result.errors.some(text => text.includes('globale')));
});

test('Globale Grundinitialisierung speichert keine Projektdateien', async () => {
  const Service = loadService();
  const stored = {};
  let retained = '';
  const service = new Service({
    workspaceState: {
      get(key) { return stored[key]; },
      async update(key, value) { stored[key] = value; }
    }
  }, {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => 'analysis',
    getGlobalKnowledge: async () => ['Explicitly approved global knowledge'],
    retain: async (_bankId, text) => { retained = text; return { ok: true, operationId: 'op-global' }; },
    recall: async () => ({ ok: true, data: {} })
  });
  const result = await service.start({
    projectName: 'Globales Grundwissen',
    bankId: 'global',
    model: 'VS Code Agent',
    intensity: 'standard',
    categories: ['global-knowledge'],
    excludePatterns: [],
    considerExisting: true,
    avoidDuplicates: true,
    architecture: false,
    database: false,
    gitHistory: false,
    openTasks: false,
    globalKnowledge: true,
    verifyStorage: true,
    savePersonalDefault: false
  }, 'global');
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(result.status === 'completed' || result.status === 'running', true);
  assert.equal(retained, 'Explicitly approved global knowledge');
  assert.equal(service.getState().status, 'interrupted');
  assert.equal(service.getState().pendingOperations, 1);
  assert.equal(service.getState().savedMemories, 0);
  assert.match(JSON.stringify(stored['nexMemory.projectInitialization.dedupV1']), /op-global/);
});

test('projektziel darf auch bei anderem globalen Banknamen nicht global sein', async () => {
  const Service = loadService();
  let retained = false;
  const service = new Service({ workspaceState: { get: () => undefined, update: async () => {} } }, {
    getTargets: () => ({ projectBankId: 'company-memory', globalBankId: 'company-memory', profileScope: 'profile' }),
    analyzeFile: async () => 'analysis',
    retain: async () => { retained = true; return { ok: true }; },
    recall: async () => ({ ok: true })
  });
  const result = await service.start({
    projectName: 'Globales Grundwissen', bankId: 'company-memory', model: 'model', intensity: 'quick',
    categories: ['global-knowledge'], excludePatterns: [], considerExisting: false, avoidDuplicates: false,
    architecture: true, database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  });
  assert.equal(result.status, 'failed');
  assert.equal(retained, false);
});

test('ein Profilwechsel während der Analyse verhindert das Speichern', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-target-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'example.ts'), 'export const example = 1;\n');
  const Service = loadService(root);
  let profile = 'first';
  let writes = 0;
  const service = new Service({ workspaceState: { get: () => undefined, update: async () => {} } }, {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: profile }),
    analyzeFile: async () => { profile = 'second'; return 'One source file.'; },
    retain: async () => { writes++; return { ok: true }; },
    recall: async () => ({ ok: true })
  });
  await service.start({
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: true,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  });
  for (let i = 0; i < 100 && service.getState().status === 'running'; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(service.getState().status, 'failed');
  assert.equal(writes, 0);
});

test('Abbruch während des Modellaufrufs verhindert die folgende Speicherung', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-cancel-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'example.ts'), 'export const example = 1;\n');
  const Service = loadService(root);
  const data = {};
  let releaseModel;
  const modelCalled = new Promise(resolve => { releaseModel = resolve; });
  let finishModel;
  const modelResult = new Promise(resolve => { finishModel = resolve; });
  let writes = 0;
  const service = new Service({ workspaceState: {
    get: key => data[key], update: async (key, value) => { data[key] = value; }
  } }, {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => { releaseModel(); return modelResult; },
    retain: async () => { writes++; return { ok: true }; },
    recall: async () => ({ ok: true })
  });
  await service.start({
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: true,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  });
  await modelCalled;
  service.cancel();
  finishModel('One source file.');
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(service.getState().status, 'interrupted');
  assert.equal(writes, 0);
  assert.equal(Object.keys(data['nexMemory.projectInitialization.dedupV1'] ?? {}).length, 0);
});

test('freigegebenes globales Wissen wird nach Neustart nicht erneut gespeichert', async () => {
  const Service = loadService();
  const data = {};
  const context = { workspaceState: {
    get: key => data[key],
    update: async (key, value) => { data[key] = value; }
  } };
  let writes = 0;
  const callbacks = {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => 'unused',
    getGlobalKnowledge: async () => ['Explicitly approved global knowledge'],
    retain: async () => { writes++; return { ok: true }; },
    recall: async () => ({ ok: true })
  };
  const options = {
    projectName: 'Global', bankId: 'global', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: false,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: true,
    verifyStorage: false, savePersonalDefault: false
  };
  for (let i = 0; i < 2; i++) {
    const service = new Service(context, callbacks);
    await service.start(options, 'global');
    for (let n = 0; n < 100 && service.getState().status === 'running'; n++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(service.getState().status, 'completed');
  }
  assert.equal(writes, 1);
  assert.doesNotMatch(JSON.stringify(data['nexMemory.projectInitialization.dedupV1']), /Explicitly approved/);
});

test('globaler Duplikatschutz gilt auch beim Wechsel des Workspace', async () => {
  const Service = loadService();
  const global = {};
  const globalState = {
    get: key => global[key],
    update: async (key, value) => { global[key] = value; }
  };
  let writes = 0;
  const callbacks = {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => 'unused',
    getGlobalKnowledge: async () => ['Approved global fact'],
    retain: async () => { writes++; return { ok: true }; },
    recall: async () => ({ ok: true })
  };
  const options = {
    projectName: 'Global', bankId: 'global', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: false,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: true,
    verifyStorage: false, savePersonalDefault: false
  };
  for (let i = 0; i < 2; i++) {
    const workspace = {};
    const service = new Service({ globalState, workspaceState: {
      get: key => workspace[key],
      update: async (key, value) => { workspace[key] = value; }
    } }, callbacks, 'global');
    await service.start(options, 'global');
    for (let n = 0; n < 100 && service.getState().status === 'running'; n++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(service.getState().status, 'completed');
    assert.equal(Object.keys(workspace).length, 0);
  }
  assert.equal(writes, 1);
});

test('Projektanalyse übermittelt weder rohe Dateiinhalte noch Konfigurationswerte', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-project-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'config.json'), '{"api_key":"synthetic-test-value"}\n');
  const Service = loadService(root);
  let modelInput = '';
  let stored = '';
  const service = new Service({ workspaceState: { get: () => undefined, update: async () => {} } }, {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'custom-global', profileScope: 'profile' }),
    analyzeFile: async (_model, facts) => { modelInput = facts; return 'One JSON file was inspected.'; },
    retain: async (_bank, text) => { stored = text; return { ok: true }; },
    recall: async () => ({ ok: true })
  });
  assert.deepEqual(await service.preview('quick', []), {
    fileCount: 1, complete: true, estimatedInputTokens: 150, skippedLargeFiles: 0
  });
  assert.equal(modelInput, '');
  await service.start({
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: false, architecture: true,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  });
  for (let i = 0; i < 100 && service.getState().status === 'running'; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(service.getState().status, 'completed');
  assert.match(modelInput, /File type: \.json/);
  assert.doesNotMatch(modelInput, /synthetic-test-value|api_key/);
  assert.match(stored, /One JSON file was inspected/);
  assert.doesNotMatch(stored, /synthetic-test-value|api_key/);
});

test('ungültige Ausschlussmuster blockieren die Analyse vor jeder Speicherung', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-exclude-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'example.ts'), 'export const example = 1;\n');
  const Service = loadService(root);
  let writes = 0;
  const service = new Service({ workspaceState: { get: () => undefined, update: async () => {} } }, {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => 'One source file.',
    retain: async () => { writes++; return { ok: true }; },
    recall: async () => ({ ok: true })
  });
  await service.start({
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: ['../outside'], considerExisting: false, avoidDuplicates: true, architecture: true,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  });
  for (let i = 0; i < 100 && service.getState().status === 'running'; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(service.getState().status, 'failed');
  assert.match(service.getState().errors.join(' '), /Ausschlussmuster/);
  assert.equal(writes, 0);
});

test('Git-Analyse übermittelt nur die Anzahl der Commits', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-git-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet', root]);
  execFileSync('git', ['-C', root, '-c', `core.hooksPath=${path.join(root, 'no-hooks')}`, '-c', 'commit.gpgsign=false',
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    'commit', '--quiet', '--allow-empty', '-m', 'synthetic commit message']);
  fs.writeFileSync(path.join(root, 'example.ts'), 'export const example = 1;\n');
  const Service = loadService(root);
  let facts = '';
  const service = new Service({ workspaceState: { get: () => undefined, update: async () => {} } }, {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async (_model, input) => { facts = input; return 'One source file.'; },
    retain: async () => ({ ok: true }),
    recall: async () => ({ ok: true })
  });
  await service.start({
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: true,
    database: false, gitHistory: true, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  });
  for (let i = 0; i < 100 && service.getState().status === 'running'; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(service.getState().status, 'completed');
  assert.match(facts, /Git commits: 1/);
  assert.doesNotMatch(facts, /synthetic commit message|example\.ts/);
});

test('unveränderte Dateien werden auch nach einem Neustart nicht erneut gespeichert', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-dedup-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'example.ts'), 'export const example = 1;\n');
  const Service = loadService(root);
  const data = {};
  const context = { workspaceState: {
    get: key => data[key],
    update: async (key, value) => { data[key] = value; }
  } };
  let writes = 0;
  let analyses = 0;
  const callbacks = {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => { analyses++; return 'One source file.'; },
    retain: async (_bank, _text, _tags, operationId) => {
      writes++;
      assert.deepEqual(Object.values(data['nexMemory.projectInitialization.dedupV1']), [`pending:${operationId}`]);
      return { ok: true };
    },
    recall: async () => ({ ok: true })
  };
  const options = {
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: true,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  };
  for (let i = 0; i < 2; i++) {
    const service = new Service(context, callbacks);
    await service.start(options);
    for (let n = 0; n < 100 && service.getState().status === 'running'; n++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(service.getState().status, 'completed');
  }
  assert.equal(writes, 1);
  const full = new Service(context, callbacks);
  await full.start({ ...options, reanalyzeUnchanged: true });
  for (let n = 0; n < 100 && full.getState().status === 'running'; n++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(full.getState().status, 'completed');
  assert.equal(analyses, 2);
  assert.equal(writes, 1);
  assert.doesNotMatch(JSON.stringify(data['nexMemory.projectInitialization.dedupV1']), /example/);
});

test('unbestätigte Speicherung wird nicht automatisch wiederholt', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-unknown-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'example.ts'), 'export const example = 1;\n');
  const Service = loadService(root);
  const data = {};
  const context = { workspaceState: {
    get: key => data[key],
    update: async (key, value) => { data[key] = value; }
  } };
  let writes = 0;
  const callbacks = {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => 'One source file.',
    retain: async () => { writes++; return { ok: false, error: 'Timeout' }; },
    recall: async () => ({ ok: true })
  };
  const options = {
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: true,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  };
  for (let i = 0; i < 2; i++) {
    const service = new Service(context, callbacks);
    await service.start(options);
    for (let n = 0; n < 100 && service.getState().status === 'running'; n++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(service.getState().status, 'failed');
  }
  assert.equal(writes, 1);
});

test('asynchrone Annahme wird nicht als abgeschlossene Speicherung ausgegeben oder wiederholt', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-pending-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'example.ts'), 'export const example = 1;\n');
  const Service = loadService(root);
  const data = {};
  const context = { workspaceState: {
    get: key => data[key],
    update: async (key, value) => { data[key] = value; }
  } };
  let writes = 0;
  const callbacks = {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => 'One source file.',
    retain: async () => { writes++; return { ok: true, operationId: 'op-pending' }; },
    recall: async () => ({ ok: true })
  };
  const options = {
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: true,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  };
  for (let i = 0; i < 2; i++) {
    const service = new Service(context, callbacks);
    await service.start(options);
    for (let n = 0; n < 100 && service.getState().status === 'running'; n++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.notEqual(service.getState().status, 'completed');
    assert.equal(service.getState().savedMemories, 0);
  }
  assert.equal(writes, 1);
  assert.match(JSON.stringify(data['nexMemory.projectInitialization.dedupV1']), /op-pending/);
});

test('ausstehende Operation wird nach Neustart anhand ihrer ID bestätigt statt erneut gesendet', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-resume-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'example.ts'), 'export const example = 1;\n');
  const Service = loadService(root);
  const data = {};
  const context = { workspaceState: {
    get: key => data[key],
    update: async (key, value) => { data[key] = value; }
  } };
  let writes = 0;
  const callbacks = {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => 'One source file.',
    retain: async () => { writes++; return { ok: false, error: 'Timeout', operationId: 'op-resume' }; },
    recall: async () => ({ ok: true })
  };
  const options = {
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: true,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: false, savePersonalDefault: false
  };
  const first = new Service(context, callbacks);
  await first.start(options);
  for (let i = 0; i < 100 && first.getState().status === 'running'; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(first.getState().status, 'interrupted');
  let checked;
  const second = new Service(context, {
    ...callbacks,
    waitForOperation: async (bank, id) => { checked = [bank, id]; return 'completed'; }
  });
  await second.start(options);
  for (let i = 0; i < 100 && second.getState().status === 'running'; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(second.getState().status, 'completed');
  assert.deepEqual(checked, ['project', 'op-resume']);
  assert.equal(writes, 1);
});

test('fehlende Recall-Bestätigung bleibt unbestätigt und führt nicht zu erneutem Retain', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-recall-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'example.ts'), 'export const example = 1;\n');
  const Service = loadService(root);
  const data = {};
  const context = { workspaceState: {
    get: key => data[key],
    update: async (key, value) => { data[key] = value; }
  } };
  let writes = 0;
  let found = false;
  const callbacks = {
    getTargets: () => ({ projectBankId: 'project', globalBankId: 'global', profileScope: 'profile' }),
    analyzeFile: async () => 'One source file.',
    retain: async () => { writes++; return { ok: true }; },
    recall: async (_bank, query) => ({ ok: true, data: { query, results: found ? [{ text: query }] : [] } })
  };
  const options = {
    projectName: 'Example', bankId: 'project', model: 'model', intensity: 'quick', categories: [],
    excludePatterns: [], considerExisting: false, avoidDuplicates: true, architecture: true,
    database: false, gitHistory: false, openTasks: false, globalKnowledge: false,
    verifyStorage: true, savePersonalDefault: false
  };
  const first = new Service(context, callbacks);
  await first.start(options);
  for (let i = 0; i < 100 && first.getState().status === 'running'; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(first.getState().status, 'interrupted');
  found = true;
  const second = new Service(context, callbacks);
  await second.start(options);
  for (let i = 0; i < 100 && second.getState().status === 'running'; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(second.getState().status, 'completed');
  assert.equal(writes, 1);
});
