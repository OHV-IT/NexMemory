const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const esbuild = require('esbuild');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function memento(initial = {}) {
  const data = { ...initial };
  return {
    get(key) { return data[key]; },
    async update(key, value) { data[key] = value; }
  };
}

function harness(globalState, workspaceState, responses) {
  const requests = [];
  const statuses = [];
  const logs = [];
  const watchers = [];
  const config = { 'globalMemory.enabled': false };
  const folder = { name: 'NexMemory', uri: { fsPath: 'C:\\projects\\NexMemory', scheme: 'file', toString: () => 'file:///NexMemory' } };
  const dispose = () => {};
  const vscode = {
    env: { remoteName: undefined },
    ConfigurationTarget: { Workspace: 2 },
    FileType: { File: 1, SymbolicLink: 64 },
    LanguageModelChatMessage: { User: text => ({ text }) },
    StatusBarAlignment: { Left: 1 },
    RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
    EventEmitter: class { event() {} fire() {} dispose() {} },
    workspace: {
      isTrusted: true,
      workspaceFolders: [folder],
      getConfiguration: () => ({ get: (key, fallback) => config[key] ?? fallback }),
      createFileSystemWatcher: pattern => {
        const watcher = { pattern, dispose, onDidCreate(fn) { this.create = fn; return { dispose }; },
          onDidChange(fn) { this.change = fn; return { dispose }; },
          onDidDelete(fn) { this.delete = fn; return { dispose }; } };
        watchers.push(watcher);
        return watcher;
      }
    },
    window: {
      createOutputChannel: () => ({ appendLine: value => logs.push(value), dispose, show() {} }),
      createStatusBarItem: () => ({
        set text(value) { statuses.push(value); }, set tooltip(value) { statuses.push(value); }, show() {}, dispose
      }),
      showWarningMessage: async () => undefined
    },
    lm: { registerMcpServerDefinitionProvider: () => ({ dispose }) }
  };
  const compiled = esbuild.buildSync({
    entryPoints: ['src/core/ExtensionController.ts'],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode']
  }).outputFiles[0].text;
  const loaded = new Module('nexmemory-test', module);
  const originalLoad = Module._load;
  Module._load = function (name, ...args) {
    return name === 'vscode' ? vscode : originalLoad.call(this, name, ...args);
  };
  try { loaded._compile(compiled, 'nexmemory-test.js'); } finally { Module._load = originalLoad; }
  const controller = new loaded.exports.ExtensionController({
    globalState, workspaceState, extensionUri: {}, secrets: { get: async () => undefined }
  });
  let projectId = 'folder:c:\\projects\\nexmemory';
  controller.detector.detect = async () => [{
    name: 'NexMemory', projectId, folderUri: folder.uri.toString(),
    environment: 'local', lastAccess: '', status: 'detected'
  }];
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    requests.push({ url, method: init.method ?? 'GET', body: init.body });
    const response = responses(url, init);
    return new Response(JSON.stringify(response.body), { status: response.status });
  };
  return {
    controller, requests, statuses, logs, watchers, vscode, config, folder,
    setProjectId(id) { projectId = id; },
    cleanup() { controller.dispose(); global.fetch = originalFetch; }
  };
}

const profile = {
  id: 'home', name: 'Home', serverUrl: 'http://localhost:8888',
  apiBasePath: '/v1/default', mcpBasePath: '/mcp',
  authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true
};

test('Einstellungs-Webview enthält ausführbares Initialisierungsskript', () => {
  const h = harness(memento(), memento(), () => ({ status: 200, body: {} }));
  try {
    const html = h.controller.settings.html();
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(script);
    assert.doesNotThrow(() => new vm.Script(script));
    assert.match(script, /startInitialization/);
    assert.match(script, /startGlobalInitialization/);
  } finally { h.cleanup(); }
});

test('neue Retain-Operation wird sofort zur Statusprüfung angemeldet', async () => {
  const h = harness(memento(), memento(), () => ({ status: 200, body: {} }));
  try {
    h.controller.profiles = [{ ...profile, serverUrl: 'http://localhost:8888/' }];
    let stored;
    let scheduled;
    h.controller.activity.add = () => {};
    h.controller.cache.setPendingRetain = async operation => { stored = operation; };
    h.controller.pollPendingRetain = operation => { scheduled = operation; };
    await h.controller.recordPendingRetain('project', 'synthetic memory', { ok: true, operationId: 'op-1' });
    assert.equal(stored.server, 'http://localhost:8888');
    assert.equal(stored.documentId, undefined);
    assert.equal(scheduled.operationId, 'op-1');
  } finally { h.cleanup(); }
});

test('Retain-Statusprüfung stoppt nach Abschluss und wechselt nicht das Profil', async () => {
  const h = harness(memento(), memento(), () => ({ status: 200, body: { status: 'completed' } }));
  try {
    h.controller.profiles = [profile];
    let updated;
    h.controller.cache.updatePendingRetain = async (_id, value) => { updated = value; };
    const operation = {
      operationId: 'op-1', profileId: 'home', server: 'http://localhost:8888/', tenant: 'default', apiBasePath: '/v1/default',
      bankId: 'project', contentHash: 'synthetic', status: 'submitted',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    };
    assert.equal(await h.controller.checkPendingRetain(operation), false);
    assert.equal(updated.status, 'completed');
    assert.equal(h.requests.length, 1);
    h.controller.profiles = [{ ...profile, id: 'other' }];
    assert.equal(await h.controller.checkPendingRetain(operation), false);
    assert.equal(h.requests.length, 1);
  } finally { h.cleanup(); }
});

test('Wissenslückenprüfung fragt nur die Projektbank ab und bewertet fehlende Treffer vorsichtig', async () => {
  const h = harness(memento(), memento(), () => ({ status: 200, body: { results: [] } }));
  try {
    h.controller.profiles = [profile];
    h.controller.projects = [{ name: 'Example', bankId: 'project' }];
    const result = await h.controller.checkInitializationGaps();
    assert.match(result, /Fehlende Treffer beweisen keine Wissenslücke/);
    assert.equal(h.requests.length, 3);
    assert.ok(h.requests.every(request => new URL(request.url).pathname.includes('/banks/project/')));
    h.controller.projects[0].bankId = 'global';
    await assert.rejects(h.controller.checkInitializationGaps(), /Projektbank/);
    assert.equal(h.requests.length, 3);
  } finally { h.cleanup(); }
});

test('Projektinitialisierung nutzt das ausgewählte Modell ohne rohe Konfigurationswerte zu übertragen', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-controller-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'config.json');
  fs.writeFileSync(file, '{"api_key":"synthetic-private-value"}');
  const h = harness(memento(), memento(), () => ({ status: 200, body: {} }));
  try {
    h.folder.uri.fsPath = root;
    h.config['retain.asyncPreferred'] = false;
    h.vscode.workspace.findFiles = async () => [{ fsPath: file }];
    h.vscode.workspace.fs = { stat: async () => ({ type: 1, size: fs.statSync(file).size }) };
    h.vscode.FileType = { File: 1, SymbolicLink: 64 };
    let prompt = '';
    h.vscode.LanguageModelChatMessage = { User: text => ({ text }) };
    h.vscode.lm.selectChatModels = async selector => {
      assert.equal(selector.id, 'selected-model');
      return [{ sendRequest: async messages => {
        prompt = messages[0].text;
        return { text: (async function* () { yield 'One JSON file was inspected.'; })() };
      } }];
    };
    h.controller.profiles = [profile];
    h.controller.projects = [{ name: 'Example', bankId: 'project' }];
    await h.controller.aiConnections.saveProfiles([{
      id: 'static', name: 'Static', provider: 'static', serverUrl: '', auth: 'none',
      model: 'static', roleModels: { project: 'static' }, contextWindow: 128000,
      maxOutputTokens: 4096, temperature: 0.2, parallelRequests: 1, timeout: 120000, enabled: true
    }], 'static');
    let lmCalls = 0;
    h.vscode.lm.selectChatModels = async () => { lmCalls++; return []; };
    await h.controller.startProjectInitialization({ intensity: 'quick' });
    for (let i = 0; i < 100 && h.controller.projectInitialization.getState().status === 'running'; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(h.controller.projectInitialization.getState().status, 'completed',
      JSON.stringify(h.controller.projectInitialization.getState().errors));
    assert.equal(lmCalls, 0);
    assert.doesNotMatch(prompt, /synthetic-private-value|api_key/);
    const request = h.requests.find(item => item.method === 'POST');
    assert.ok(request);
    assert.doesNotMatch(request.body, /synthetic-private-value|api_key/);
    const operations = await h.controller.cache.getPendingRetains('home', profile.serverUrl, 'project');
    assert.equal(operations.length, 1);
    assert.equal(operations[0].status, 'completed');
    assert.ok(operations[0].operationId);
    assert.doesNotMatch(JSON.stringify(operations), /synthetic-private-value|api_key/);
  } finally { h.cleanup(); }
});

test('Projektinitialisierung startet ohne feste KI-Anbindung nicht', async () => {
  const h = harness(memento(), memento(), () => ({ status: 200, body: {} }));
  try {
    h.controller.projects = [{ name: 'Example', bankId: 'project' }];
    await h.controller.aiConnections.saveProfiles([], '');
    await assert.rejects(
      h.controller.startProjectInitialization({ intensity: 'quick' }),
      /Keine feste KI-Anbindung/
    );
  } finally { h.cleanup(); }
});

test('Profil aus altem Workspace wird übernommen und neue Projektbank nutzt den Projektnamen', async () => {
  const globalState = memento();
  const old = harness(globalState, memento({ 'nexMemory.connectionProfiles': [profile] }), () => ({
    status: 401, body: {}
  }));
  try { await old.controller.start(); } finally { old.cleanup(); }
  assert.equal(globalState.get('nexMemory.connectionProfiles')[0].serverUrl, profile.serverUrl);

  let exists = false;
  const workspace = memento();
  const h = harness(globalState, workspace, (_url, init) => {
    if (init.method === 'PUT') { exists = true; return { status: 200, body: {} }; }
    return { status: 200, body: { banks: exists ? [{ bank_id: 'nexmemory' }] : [], total: exists ? 1 : 0 } };
  });
  try {
    await h.controller.start();
    assert.deepEqual(h.requests.filter(r => r.method === 'PUT').map(r => [new URL(r.url).pathname, r.body]),
      [['/v1/default/banks/nexmemory', '{}']]);
    assert.equal(workspace.get('nexMemory.projectMappings')[0].bankId, 'nexmemory');
    h.setProjectId('git:github.com/ohv-it/nexmemory');
    await h.controller.initialize();
    assert.equal(h.requests.filter(r => r.method === 'PUT').length, 1);
    assert.equal(workspace.get('nexMemory.projectMappings')[0].bankId, 'nexmemory');
  } finally { h.cleanup(); }
});

test('git init stößt eine erneute Erkennung an, ohne eine zweite Bank zu erstellen', async () => {
  let exists = false;
  const workspace = memento();
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), workspace, (_url, init) => {
    if (init.method === 'PUT') { exists = true; return { status: 200, body: {} }; }
    return { status: 200, body: { banks: exists ? [{ bank_id: 'nexmemory' }] : [], total: exists ? 1 : 0 } };
  });
  try {
    await h.controller.start();
    h.setProjectId('git:github.com/ohv-it/nexmemory');
    h.watchers.find(w => w.pattern.pattern === '.git').create();
    await new Promise(resolve => setTimeout(resolve, 750));
    assert.equal(workspace.get('nexMemory.projectMappings')[0].projectId, 'git:github.com/ohv-it/nexmemory');
    assert.equal(h.requests.filter(r => r.method === 'PUT').length, 1);
  } finally { h.cleanup(); }
});

test('Authentifizierungsfehler erzeugt keine Bank und wird im Status angezeigt', async () => {
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), memento(), () => ({
    status: 401, body: {}
  }));
  try {
    await h.controller.start();
    assert.equal(h.requests.filter(r => r.method === 'PUT').length, 0);
    assert.ok(h.statuses.some(s => s.includes('Authentifizierung')));
  } finally { h.cleanup(); }
});

test('Fehlender Listen-Endpunkt wird nicht als fehlende Bank interpretiert', async () => {
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), memento(), () => ({
    status: 404, body: {}
  }));
  try {
    await h.controller.start();
    assert.equal(h.requests.filter(r => r.method === 'PUT').length, 0);
    assert.ok(h.statuses.some(s => s.includes('Speicherbankprüfung fehlgeschlagen')));
  } finally { h.cleanup(); }
});

test('Eine vorhandene gleichnamige Bank wird nicht ungefragt zugeordnet oder verändert', async () => {
  const workspace = memento();
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), workspace, () => ({
    status: 200, body: { banks: [{ bank_id: 'nexmemory' }], total: 1 }
  }));
  try {
    await h.controller.start();
    assert.equal(h.requests.filter(r => r.method === 'PUT').length, 0);
    assert.equal(workspace.get('nexMemory.projectMappings')[0].bankId, undefined);
  } finally { h.cleanup(); }
});

test('Alte, aus der Git-Adresse gebildete Zuordnung wird einmalig auf den Ordnernamen umgestellt', async () => {
  const oldId = 'github.com-ohv-it-nexmemory';
  const workspace = memento({ 'nexMemory.projectMappings': [{
    name: 'NexMemory', projectId: 'git:github.com/ohv-it/nexmemory', folderUri: 'file:///NexMemory',
    bankId: oldId, status: 'active'
  }] });
  const banks = [oldId];
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), workspace, (url, init) => {
    if (init.method === 'PUT') { banks.push(new URL(url).pathname.split('/').at(-1)); return { status: 200, body: {} }; }
    return { status: 200, body: { banks: banks.map(bank_id => ({ bank_id })), total: banks.length } };
  });
  h.setProjectId('git:github.com/ohv-it/nexmemory');
  try {
    await h.controller.start();
    assert.equal(workspace.get('nexMemory.projectMappings')[0].bankId, 'nexmemory');
    assert.deepEqual(banks, [oldId, 'nexmemory']);
  } finally { h.cleanup(); }
});

test('Verbindungstest meldet eine HTML-Loginseite nicht als Erfolg', async () => {
  const h = harness(memento(), memento(), () => ({ status: 200, body: '<html>Login</html>' }));
  try {
    assert.equal((await h.controller.testProfile(profile)).ok, false);
  } finally { h.cleanup(); }
});

test('Mission PATCH verwendet updates und verifiziert die Konfiguration per GET', async () => {
  let mission = 'alte Mission';
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), memento(), (url, init) => {
    if (new URL(url).pathname.endsWith('/banks/nexmemory/config')) {
      if (init.method === 'PATCH') {
        const updates = JSON.parse(init.body).updates;
        mission = updates.retain_mission;
        return { status: 200, body: { config: { retain_mission: mission }, overrides: {} } };
      }
      return { status: 200, body: { config: { retain_mission: mission }, overrides: {} } };
    }
    if (init.method === 'PUT') return { status: 200, body: {} };
    return { status: 200, body: { banks: [{ bank_id: 'nexmemory' }], total: 1 } };
  });
  try {
    await h.controller.start();
    await h.controller.saveMission('nexmemory', 'retain_mission', 'neue Mission');
    assert.equal(mission, 'neue Mission');
    const patch = h.requests.find(r => r.method === 'PATCH');
    assert.ok(patch);
    assert.deepEqual(JSON.parse(patch.body), { updates: { retain_mission: 'neue Mission' } });
  } finally { h.cleanup(); }
});

test('Fehlende Projektbank-ID verhindert jede Mission-Mutation', async () => {
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), memento(), () => ({
    status: 200, body: { banks: [], total: 0 }
  }));
  try {
    await h.controller.start();
    await assert.rejects(
      h.controller.saveMission('', 'retain_mission', 'nicht speichern'),
      /Keine Ziel-Speicherbank/
    );
    assert.equal(h.requests.filter(r => r.method === 'PATCH').length, 0);
  } finally { h.cleanup(); }
});

test('Projektbank-ID mit globaler Bank-ID wird blockiert', async () => {
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), memento(), (url, init) => {
    if (new URL(url).pathname.endsWith('/banks/global/config') && init.method === 'PATCH') {
      return { status: 200, body: { config: { retain_mission: 'verboten' } } };
    }
    return { status: 200, body: { banks: [{ bank_id: 'global' }], total: 1 } };
  });
  h.controller.projects = [{ name: 'NexMemory', projectId: 'folder:test', folderUri: 'file:///test', environment: 'local', lastAccess: '', status: 'active', bankId: 'global' }];
  try {
    await h.controller.start();
    await assert.rejects(
      h.controller.saveMission('global', 'retain_mission', 'verboten'),
      /globale Speicherbank/
    );
  } finally { h.cleanup(); }
});

test('Projektmission verwendet ausschließlich die Projektbank-URL', async () => {
  let patchUrl = '';
  let patchBody = '';
  let mission = 'alt';
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), memento(), (url, init) => {
    if (init.method === 'PATCH') {
      patchUrl = new URL(url).pathname;
      patchBody = init.body;
      mission = 'projektmission';
      return { status: 200, body: { config: { retain_mission: mission } } };
    }
    if (new URL(url).pathname.endsWith('/banks/nexmemory/config')) {
      return { status: 200, body: { config: { retain_mission: mission }, overrides: {} } };
    }
    return { status: 200, body: { banks: [{ bank_id: 'nexmemory' }], total: 1 } };
  });
  try {
    await h.controller.start();
    await h.controller.saveMission('nexmemory', 'retain_mission', 'projektmission');
    assert.equal(patchUrl, '/v1/default/banks/nexmemory/config');
    assert.deepEqual(JSON.parse(patchBody), { updates: { retain_mission: 'projektmission' } });
  } finally { h.cleanup(); }
});

test('Mission 405 wird als Fehler mit Allow-Diagnose zurückgegeben', async () => {
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), memento(), (url, init) => {
    if (new URL(url).pathname.endsWith('/banks/nexmemory/config') && (init.method === undefined || init.method === 'GET')) {
      return { status: 200, body: { config: { retain_mission: 'alt' }, overrides: {} } };
    }
    if (new URL(url).pathname.endsWith('/banks/nexmemory/config')) {
      return { status: 405, body: { detail: 'Method Not Allowed' } };
    }
    return { status: 200, body: { banks: [{ bank_id: 'nexmemory' }], total: 1 } };
  });
  try {
    await h.controller.start();
    await assert.rejects(
      h.controller.saveMission('nexmemory', 'retain_mission', 'neu'),
      error => error instanceof Error && error.message.includes('HTTP 405')
    );
  } finally { h.cleanup(); }
});

test('Speicherbankprüfung berücksichtigt weitere Seiten', async () => {
  const workspace = memento();
  const h = harness(memento({ 'nexMemory.connectionProfiles': [profile] }), workspace, url => {
    const offset = Number(new URL(url).searchParams.get('offset'));
    return { status: 200, body: {
      banks: offset === 0 ? Array.from({ length: 100 }, (_, i) => ({ bank_id: `other-${i}` })) : [{ bank_id: 'nexmemory' }],
      total: 101
    } };
  });
  try {
    await h.controller.start();
    assert.ok(h.requests.some(r => new URL(r.url).searchParams.get('offset') === '100'));
    assert.equal(h.requests.filter(r => r.method === 'PUT').length, 0);
  } finally { h.cleanup(); }
});
