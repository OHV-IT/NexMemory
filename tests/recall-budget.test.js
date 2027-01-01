const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const esbuild = require('esbuild');

function loadClient() {
  const vscode = {};
  const compiled = esbuild.buildSync({
    entryPoints: ['src/hindsight/HindsightClient.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['vscode']
  }).outputFiles[0].text;
  const loaded = new Module('nexmemory-client-test', module);
  const originalLoad = Module._load;
  Module._load = function (name, ...args) {
    return name === 'vscode' ? vscode : originalLoad.call(this, name, ...args);
  };
  try {
    loaded._compile(compiled, 'nexmemory-client-test.js');
  } finally {
    Module._load = originalLoad;
  }
  return loaded.exports.HindsightClient;
}

test('Recall normalisiert numerisches Budget auf mid', async () => {
  const HindsightClient = loadClient();
  let requestBody;
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    requestBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  };
  const client = new HindsightClient(
    { id: 'test', name: 'Test', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true },
    { get: async () => undefined },
    { warn() {}, error() {}, debug() {}, trace() {} }
  );
  try {
    await client.recall('nexmemory', 'test query', 4);
    assert.deepEqual(requestBody, { query: 'test query', budget: 'mid', max_tokens: 4096 });
  } finally {
    global.fetch = originalFetch;
  }
});

test('Recall akzeptiert low und überträgt separates max_tokens', async () => {
  const HindsightClient = loadClient();
  let requestBody;
  const originalFetch = global.fetch;
  global.fetch = async (_url, init) => {
    requestBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  };
  const client = new HindsightClient(
    { id: 'test', name: 'Test', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true },
    { get: async () => undefined },
    { warn() {}, error() {}, debug() {}, trace() {} }
  );
  try {
    await client.recall('nexmemory', 'test query', 'low', 512);
    assert.deepEqual(requestBody, { query: 'test query', budget: 'low', max_tokens: 512 });
  } finally {
    global.fetch = originalFetch;
  }
});

test('Global- und Projekt-Recall verwenden getrennte Bankpfade', async () => {
  const HindsightClient = loadClient();
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: new URL(url).pathname, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  };
  const client = new HindsightClient(
    { id: 'test', name: 'Test', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true },
    { get: async () => undefined },
    { warn() {}, error() {}, debug() {}, trace() {} }
  );
  try {
    await client.recall('global', 'global preferences', 'mid', 4096);
    await client.recall('nexmemory', 'project status', 'mid', 4096);
    assert.deepEqual(calls.map(call => call.url), [
      '/v1/default/banks/global/memories/recall',
      '/v1/default/banks/nexmemory/memories/recall'
    ]);
    for (const call of calls) assert.equal(call.body.budget, 'mid');
  } finally {
    global.fetch = originalFetch;
  }
});

test('Reflect verwendet validiertes Budget und Retain item-Array', async () => {
  const HindsightClient = loadClient();
  const originalFetch = global.fetch;
  const bodies = [];
  global.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const client = new HindsightClient(
    { id: 'test', name: 'Test', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true },
    { get: async () => undefined },
    { warn() {}, error() {}, debug() {}, trace() {} }
  );
  try {
    await client.reflect('nexmemory', 'decision', 'high', 1024);
    await client.retain('nexmemory', 'confirmed solution', ['solution']);
    assert.deepEqual(bodies[0], { query: 'decision', budget: 'high', max_tokens: 1024 });
    assert.deepEqual(bodies[1], { items: [{ content: 'confirmed solution', tags: ['solution'] }], async: false });
  } finally {
    global.fetch = originalFetch;
  }
});
