const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const esbuild = require('esbuild');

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
    controller, requests, statuses, logs, watchers,
    setProjectId(id) { projectId = id; },
    cleanup() { controller.dispose(); global.fetch = originalFetch; }
  };
}

const profile = {
  id: 'home', name: 'Home', serverUrl: 'http://localhost:8888',
  apiBasePath: '/v1/default', mcpBasePath: '/mcp',
  authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true
};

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
