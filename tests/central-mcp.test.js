const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const esbuild = require('esbuild');

function bundleModule(entryPoint, exportsName) {
  const compiled = esbuild.buildSync({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['vscode']
  }).outputFiles[0].text;
  const loaded = new Module(`nexmemory-${exportsName}-test`, module);
  const originalLoad = Module._load;
  Module._load = function (name, ...args) {
    if (name === 'vscode') return {
      Uri: { parse: value => ({ value }) },
      McpHttpServerDefinition: class {
        constructor(label, uri, headers, version) { Object.assign(this, { label, uri, headers, version }); }
      },
      McpStdioServerDefinition: class {
        constructor(label, command, args, env, version) { Object.assign(this, { label, command, args, env, version }); }
      },
      EventEmitter: class {
        constructor() { this.event = () => {}; }
        fire() {}
        dispose() {}
      }
    };
    return originalLoad.call(this, name, ...args);
  };
  try {
    loaded._compile(compiled, `nexmemory-${exportsName}-test.js`);
  } finally {
    Module._load = originalLoad;
  }
  return loaded.exports;
}

test('zentraler MCP-Modus registriert genau einen Server', () => {
  const { McpDefinitionProvider } = bundleModule('src/mcp/McpDefinitionProvider.ts', 'provider');
  const provider = new McpDefinitionProvider();
  provider.setState(
    [{ id: 'home', name: 'Home', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true }],
    [{ name: 'NexMemory', projectId: 'folder:nexmemory', folderUri: 'file:///NexMemory', environment: 'local', bankId: 'nexmemory', lastAccess: '', status: 'active' }],
    undefined,
    'home',
    'global',
    'central',
    'http://127.0.0.1:54321/mcp'
  );
  const definitions = provider.provideMcpServerDefinitions();
  assert.equal(definitions.length, 1);
  assert.equal(definitions[0].label, 'NexMemory');
  assert.equal(definitions[0].command, process.execPath);
  assert.ok(definitions[0].args.includes('--url'));
  assert.ok(definitions[0].args.includes('http://127.0.0.1:54321/mcp'));
});

test('separate Registrierung bleibt ein expliziter Modus und zentraler Modus erzeugt keine doppelte Hindsight-ID', () => {
  const { McpDefinitionProvider } = bundleModule('src/mcp/McpDefinitionProvider.ts', 'provider');
  const provider = new McpDefinitionProvider();
  const profile = { id: 'home', name: 'Home', serverUrl: 'http://localhost:8888', apiBasePath: '/v1/default', mcpBasePath: '/mcp', authMethod: 'none', timeout: 1000, maxRetries: 0, enabled: true };
  const projects = [{ name: 'NexMemory', projectId: 'folder:nexmemory', folderUri: 'file:///NexMemory', environment: 'local', bankId: 'nexmemory', lastAccess: '', status: 'active' }];
  provider.setState([profile], projects, undefined, 'home', 'global', 'separate');
  const separate = provider.provideMcpServerDefinitions();
  assert.equal(separate.length, 2);
  assert.deepEqual(separate.map(item => item.label).sort(), ['NexMemory – Global', 'NexMemory – NexMemory']);

  provider.setState([profile], projects, undefined, 'home', 'global', 'disabled');
  assert.equal(provider.provideMcpServerDefinitions().length, 0);
});

test('retain_auto klassifiziert Projekt- und Global-Signale', () => {
  const { classifyRetainTarget } = bundleModule('src/mcp/CentralMcpServer.ts', 'central');
  assert.deepEqual(classifyRetainTarget('Projektfehler in src/core und Test für NexMemory'), ['project']);
  assert.deepEqual(classifyRetainTarget('Benutzerpräferenz: Kommunikation auf Deutsch'), ['global']);
  assert.deepEqual(classifyRetainTarget('Projektarchitektur und projektübergreifender Sicherheitsstandard'), ['global', 'project']);
});

test('zentraler MCP-Endpunkt antwortet auf JSON-RPC Initialize und Tools-Listen', async () => {
  const { CentralMcpServer } = bundleModule('src/mcp/CentralMcpServer.ts', 'central');
  const server = new CentralMcpServer({
    targets: () => ({ globalBankId: 'global', projectBankId: 'nexmemory', profileId: 'home', serverUrl: 'http://localhost:8888' }),
    recall: async () => ({ ok: true, data: { results: [] } }),
    retain: async () => ({ ok: true }),
    reflect: async () => ({ ok: true, data: { result: 'ok' } }),
    toolEnabled: () => true,
    recordTool: () => {}
  }, { info() {}, warn() {}, error(message) { console.log(message); } });
  const url = await server.start();
  try {
    const initialize = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } }
      })
    });
    const initializeText = await initialize.text();
    if (initialize.status !== 200) throw new Error(`Initialize HTTP ${initialize.status}: ${initializeText}`);
    assert.equal(initialize.status, 200);
    assert.match(initializeText, /NexMemory/);

    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized'
      })
    });

    const tools = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {}
      })
    });
    const toolsText = await tools.text();
    if (tools.status !== 200) throw new Error(`Tools-list HTTP ${tools.status}: ${toolsText}`);
    assert.equal(tools.status, 200);
    assert.match(toolsText, /recall_project/);

    const statusCall = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'memory_status', arguments: {} }
      })
    });
    assert.equal(statusCall.status, 200);
    const statusText = await statusCall.text();
    assert.match(statusText, /nexmemory/);

    const recallCall = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'recall_project', arguments: { query: 'project status', budget: 'mid', max_tokens: 4096 } }
      })
    });
    assert.equal(recallCall.status, 200);
  } finally {
    await server.dispose();
  }
});
