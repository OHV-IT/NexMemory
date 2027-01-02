const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.resolve('.github/scripts/release-notes.cjs');

test('release notes extract only the exact requested changelog section', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-release-'));
  try {
    fs.writeFileSync(path.join(dir, 'CHANGELOG.md'),
      '# Changelog\n\n## 1.2.30\n\nWrong\n\n## [1.2.3] - date\n\nCorrect\n\n## 1.2.2\n\nOlder\n');
    const result = spawnSync(process.execPath, [script, '1.2.3'], { cwd: dir });
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(fs.readFileSync(path.join(dir, 'release-notes.md'), 'utf8'), 'Correct\n');
    const missing = spawnSync(process.execPath, [script, '1.2.4'], { cwd: dir });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr.toString(), /Missing CHANGELOG/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
