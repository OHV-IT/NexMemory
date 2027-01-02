const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const esbuild = require('esbuild');

function loadService() {
  const compiled = esbuild.buildSync({
    entryPoints: ['src/ai/AIConnectionService.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['vscode']
  }).outputFiles[0].text;
  const loaded = new Module('nexmemory-ai-test', module);
  const originalLoad = Module._load;
  Module._load = function (name, ...args) {
    if (name === 'vscode') return {
      lm: { selectChatModels: async () => [{ id: 'configured-vscode-model', name: 'Configured VS Code Model' }] },
      LanguageModelChatMessage: { User: text => ({ role: 'user', text }) }
    };
    return originalLoad.call(this, name, ...args);
  };
  try {
    loaded._compile(compiled, 'nexmemory-ai-test.js');
  } finally {
    Module._load = originalLoad;
  }
  return loaded.exports.AIConnectionService;
}

function context(initialProfiles = []) {
  const global = { 'nexMemory.aiProfiles': initialProfiles, 'nexMemory.aiActiveProfile': initialProfiles[0]?.id };
  const secrets = new Map();
  return {
    globalState: {
      get: key => global[key],
      update: async (key, value) => { global[key] = value; }
    },
    secrets: {
      get: async key => secrets.get(key),
      store: async (key, value) => { secrets.set(key, value); },
      delete: async key => { secrets.delete(key); }
    }
  };
}

const baseProfile = {
  id: 'test', name: 'Test', provider: 'openai', serverUrl: 'http://localhost:1234',
  auth: 'bearer', model: 'test-model', roleModels: { project: 'test-model' },
  contextWindow: 128000, maxOutputTokens: 4096, temperature: 0.2,
  parallelRequests: 2, timeout: 1000, enabled: true
};

test('OpenAI-kompatible Modelle werden über GET /v1/models geladen', async () => {
  const Service = loadService();
  const ctx = context([baseProfile]);
  const service = new Service(ctx);
  const originalFetch = global.fetch;
  try {
    global.fetch = async url => {
      assert.equal(url, 'http://localhost:1234/v1/models');
      return new Response(JSON.stringify({ data: [{ id: 'test-model' }, { id: 'other-model' }] }), { status: 200 });
    };
    const result = await service.testConnection(baseProfile);
    assert.equal(result.ok, true);
    assert.deepEqual(result.models.map(model => model.id), ['test-model', 'other-model']);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Ollama verwendet native Modell- und Chat-Endpunkte', async () => {
  const Service = loadService();
  const ctx = context();
  const service = new Service(ctx);
  const profile = { ...baseProfile, provider: 'ollama', auth: 'none', serverUrl: 'http://localhost:11434' };
  const originalFetch = global.fetch;
  try {
    let call = 0;
    global.fetch = async (url, init) => {
      call++;
      if (url === 'http://localhost:11434/api/tags') {
        return new Response(JSON.stringify({ models: [{ name: 'llama3.2' }] }), { status: 200 });
      }
      assert.equal(url, 'http://localhost:11434/api/chat');
      assert.equal(JSON.parse(init.body).model, 'test-model');
      return new Response(JSON.stringify({ message: { content: 'static safe result' } }), { status: 200 });
    };
    assert.equal((await service.listModels(profile))[0].id, 'llama3.2');
    assert.equal(await service.complete(profile, 'project', 'aggregate facts'), 'static safe result');
    assert.equal(call, 2);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Statische Analyse benötigt keine Cloud- oder VS-Code-Modellauswahl', async () => {
  const Service = loadService();
  const ctx = context();
  const service = new Service(ctx);
  const profile = { ...baseProfile, provider: 'static', model: 'static', roleModels: { project: 'static' } };
  const text = await service.complete(profile, 'project', 'File type: .ts\nGit commits: 3');
  assert.match(text, /Statische Projektanalyse/);
  assert.match(text, /Git commits: 3/);
});

test('API-Key wird ausschließlich in SecretStorage gespeichert', async () => {
  const Service = loadService();
  const ctx = context([baseProfile]);
  const service = new Service(ctx);
  await service.setApiKey('test', 'synthetic-key');
  assert.equal(await service.getApiKey('test'), 'synthetic-key');
  await service.removeApiKey('test');
  assert.equal(await service.getApiKey('test'), undefined);
});
