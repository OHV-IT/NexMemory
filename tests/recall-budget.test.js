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

test('API-Version wird am Root-Endpunkt abgefragt', async () => {
  const HindsightClient = loadClient();
  const originalFetch = global.fetch;
  let urlSeen = '';
  global.fetch = async (url) => {
    urlSeen = new URL(url).pathname;
    return new Response(JSON.stringify({ api_version: '1.4.1' }), { status: 200 });
  };
  const client = new HindsightClient(
    { id: 'test', name: 'Test', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true },
    { get: async () => undefined },
    { warn() {}, error() {}, debug() {}, trace() {} }
  );
  try {
    const result = await client.getVersion();
    assert.equal(result.ok, true);
    assert.equal(urlSeen, '/version');
  } finally {
    global.fetch = originalFetch;
  }
});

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

test('Asynchrone Retain-Operation kann über Operationsstatus geprüft werden', async () => {
  const HindsightClient = loadClient();
  const originalFetch = global.fetch;
  let urlSeen = '';
  global.fetch = async (url, init) => {
    urlSeen = new URL(url).pathname;
    return new Response(JSON.stringify({ operation_id: '550e8400-e29b-41d4-a716-446655440000', status: 'completed' }), { status: 200 });
  };
  const client = new HindsightClient(
    { id: 'test', name: 'Test', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true },
    { get: async () => undefined },
    { warn() {}, error() {}, debug() {}, trace() {} }
  );
  try {
    const result = await client.getOperationStatus('nexmemory', '550e8400-e29b-41d4-a716-446655440000');
    assert.equal(result.ok, true);
    assert.equal(urlSeen, '/v1/default/banks/nexmemory/operations/550e8400-e29b-41d4-a716-446655440000');
  } finally {
    global.fetch = originalFetch;
  }
});

test('Statusabfrage verwendet den konfigurierten Timeout', async () => {
  const HindsightClient = loadClient();
  const client = new HindsightClient(
    { id: 'test', name: 'Test', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true },
    { get: async () => undefined },
    { warn() {}, error() {}, debug() {}, trace() {} }
  );
  let observed;
  client.request = async (_path, _init, timeout) => { observed = timeout; return { ok: true }; };
  await client.getOperationStatus('project', 'op-1', 12345);
  assert.equal(observed, 12345);
});

test('Retain wiederholt bei Server- und Netzwerkfehlern keine möglicherweise erfolgte Speicherung', async () => {
  const HindsightClient = loadClient();
  const originalFetch = global.fetch;
  const client = new HindsightClient(
    { id: 'test', name: 'Test', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 2, enabled: true },
    { get: async () => undefined },
    { warn() {}, error() {}, debug() {}, trace() {} }
  );
  try {
    for (const fail of [
      async () => new Response('error', { status: 500 }),
      async () => { throw new Error('connection lost'); }
    ]) {
      let calls = 0;
      global.fetch = async (...args) => { calls++; return fail(...args); };
      const result = await client.retain('project', 'synthetic memory');
      assert.equal(result.ok, false);
      assert.equal(calls, 1);
    }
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
    assert.equal(bodies[1].items[0].content, 'confirmed solution');
    assert.deepEqual(bodies[1].items[0].tags, ['solution']);
    assert.equal(bodies[1].async, true);
    assert.match(bodies[1].operation_id, /^[0-9a-f-]{36}$/);
  } finally {
    global.fetch = originalFetch;
  }
});
