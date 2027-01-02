const path = require('node:path');
const { createRequire } = require('node:module');
const yauzl = createRequire(path.resolve('package.json'))('yauzl');

const filename = process.argv[2];
if (!filename) throw new Error('VSIX filename required');

const allowed = new Set([
  '[Content_Types].xml',
  'extension.vsixmanifest',
  'extension/package.json',
  'extension/readme.md',
  'extension/changelog.md',
  'extension/nexmemory-extension-icon.png',
  'extension/LICENSE.txt',
  'extension/dist/extension.js',
  'extension/dist/nexmemory-mcp-bridge.cjs'
]);
const required = new Set(allowed);
yauzl.open(filename, { lazyEntries: true }, (error, zip) => {
  if (error) throw error;
  zip.on('error', error => { throw error; });
  zip.on('entry', entry => {
    if (!allowed.has(entry.fileName)) {
      throw new Error(`Unexpected VSIX entry: ${entry.fileName}`);
    }
    required.delete(entry.fileName);
    zip.readEntry();
  });
  zip.on('end', () => {
    if (required.size) throw new Error(`Missing VSIX entries: ${[...required].join(', ')}`);
    console.log(`Verified ${filename}: ${allowed.size} approved entries`);
  });
  zip.readEntry();
});
