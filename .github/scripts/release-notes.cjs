const fs = require('node:fs');
const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error('Invalid release version');
}
const changelog = fs.readFileSync('CHANGELOG.md', 'utf8');
const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const match = changelog.match(new RegExp(`^## \\[?${escaped}\\]?(?:\\s.*)?\\r?\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm'));
if (!match || !match[1].trim()) throw new Error(`Missing CHANGELOG.md section for ${version}`);
fs.writeFileSync('release-notes.md', match[1].trim() + '\n');
