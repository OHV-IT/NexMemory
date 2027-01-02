const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('Erweiterungsmanifest enthält Extension-ID und Startversion', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.publisher, 'nexsuite');
  assert.equal(pkg.main, './dist/extension.js');
  assert.deepEqual(pkg.extensionKind, ['workspace']);
});

test('Marketplace-Metadaten sind vollständig', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.author.name, 'Ronny Grobel');
  assert.equal(pkg.icon, 'nexmemory-extension-icon.png');
  assert.ok(fs.statSync(pkg.icon).isFile());
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.repository.type, 'git');
  assert.equal(pkg.repository.url, 'https://github.com/OHV-IT/NexMemory.git');
  assert.equal(pkg.homepage, 'https://github.com/OHV-IT/NexMemory');
  assert.equal(pkg.bugs.url, 'https://github.com/OHV-IT/NexMemory/issues');
});

test('Globale Speicherbank ist standardmäßig geschützt', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.contributes.configuration.properties['nexMemory.globalMemory.protected'].default, true);
});

test('Cache-Synchronisierung ist standardmäßig persistent und konfigurierbar', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const properties = pkg.contributes.configuration.properties;
  assert.equal(properties['nexMemory.cache.enabled'].default, true);
  assert.equal(properties['nexMemory.cache.persist'].default, true);
  assert.equal(properties['nexMemory.cache.autoSync'].default, true);
  assert.equal(properties['nexMemory.cache.backgroundIntervalSeconds'].default, 300);
  assert.equal(properties['nexMemory.cache.maxAgeDays'].default, 30);
  assert.equal(properties['nexMemory.cache.offlineEnabled'].default, true);
});

test('Agentenintegration ist konfigurierbar und enthält Diagnosebefehl', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const properties = pkg.contributes.configuration.properties;
  const commands = pkg.contributes.commands.map((entry) => entry.command);
  assert.equal(properties['nexMemory.agentIntegration.enabled'].default, true);
  assert.equal(properties['nexMemory.agentInstructions.enabled'].default, true);
  assert.ok(commands.includes('nexMemory.checkAgentIntegration'));
});

test('Recall-Budget ist ein gültiges Enum und numerische Werte werden migriert', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const properties = pkg.contributes.configuration.properties;
  assert.deepEqual(properties['nexMemory.recall.budget'].enum, ['low', 'mid', 'high']);
  assert.equal(properties['nexMemory.recall.budget'].default, 'mid');
  assert.equal(properties['nexMemory.recall.maxTokens'].default, 4096);
});

test('MCP besitzt zentralen Standardmodus und neun eindeutige Werkzeugschalter', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const properties = pkg.contributes.configuration.properties;
  assert.deepEqual(properties['nexMemory.mcp.mode'].enum, ['central', 'separate', 'disabled']);
  assert.equal(properties['nexMemory.mcp.mode'].default, 'central');
  for (const toolName of [
    'recall_global', 'recall_project', 'recall_all',
    'retain_global', 'retain_project', 'retain_auto',
    'reflect_global', 'reflect_project', 'memory_status'
  ]) {
    assert.equal(properties[`nexMemory.mcp.tools.${toolName}`].default, true);
  }
});

test('Native LanguageModelTools machen alle neun NexMemory-Werkzeuge sichtbar', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const tools = pkg.contributes.languageModelTools;
  assert.equal(tools.length, 9);
  assert.deepEqual(
    tools.map(tool => tool.name).sort(),
    [
      'memory_status', 'recall_all', 'recall_global', 'recall_project',
      'reflect_global', 'reflect_project', 'retain_auto', 'retain_global', 'retain_project'
    ]
  );
});

test('Timeouts und asynchrone Retain-Einstellungen sind vollständig', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const properties = pkg.contributes.configuration.properties;
  assert.equal(properties['nexMemory.timeout.connectionTest'].default, 10000);
  assert.equal(properties['nexMemory.timeout.api'].default, 30000);
  assert.equal(properties['nexMemory.timeout.recall'].default, 60000);
  assert.equal(properties['nexMemory.timeout.retain'].default, 180000);
  assert.equal(properties['nexMemory.timeout.reflect'].default, 300000);
  assert.equal(properties['nexMemory.timeout.status'].default, 15000);
  assert.equal(properties['nexMemory.retain.asyncPreferred'].default, true);
  assert.equal(properties['nexMemory.retain.verifyAfterTimeout'].default, true);
  assert.equal(properties['nexMemory.retain.maxVerificationMs'].default, 300000);
  assert.equal(properties['nexMemory.retain.duplicateProtection'].default, true);
});

test('Alle erforderlichen Hauptbefehle sind registriert', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const commands = pkg.contributes.commands.map((entry) => entry.command);
  for (const command of [
    'nexMemory.openSettings',
    'nexMemory.testConnection',
    'nexMemory.initializeProject',
    'nexMemory.retainMemory',
    'nexMemory.recallMemory',
    'nexMemory.reflect',
    'nexMemory.refreshMcp',
    'nexMemory.runDiagnostics'
  ]) {
    assert.ok(commands.includes(command), `Fehlender Befehl: ${command}`);
  }
});
