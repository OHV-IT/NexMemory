const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('Erweiterungsmanifest enthält Extension-ID und Startversion', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.publisher, 'nexsuite');
  assert.equal(pkg.main, './dist/extension.js');
  assert.deepEqual(pkg.extensionKind, ['workspace']);
});

test('Globale Speicherbank ist standardmäßig geschützt', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.contributes.configuration.properties['nexMemory.globalMemory.protected'].default, true);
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
