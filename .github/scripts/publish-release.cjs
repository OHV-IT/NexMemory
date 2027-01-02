const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

function hashFile(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function checksum(hash, name) {
  return `${hash}  ${name}\n`;
}

async function publishRelease({ version, tag, getRelease, gh, artifactDir }) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) || tag !== `v${version}`) {
    throw new Error('Release tag does not match the package version');
  }
  const name = `nexmemory-${version}.vsix`;
  const checksumName = `${name}.sha256`;
  const vsix = path.join(artifactDir, name);
  const checksumFile = path.join(artifactDir, checksumName);
  if (!fs.existsSync(vsix) || !fs.statSync(vsix).isFile() || fs.statSync(vsix).size === 0) {
    throw new Error(`Missing or empty VSIX: ${vsix}`);
  }
  if (!fs.existsSync(checksumFile) ||
      fs.readFileSync(checksumFile, 'utf8') !== checksum(hashFile(vsix), name)) {
    throw new Error(`Missing or incorrect SHA256 file: ${checksumFile}`);
  }

  let release = await getRelease();
  if (!release) {
    const args = ['release', 'create', tag, '--verify-tag', '--draft', '--title', tag, '--notes-file', 'release-notes.md'];
    if (version.includes('-')) args.push('--prerelease');
    gh(args);
    for (let attempt = 0; attempt < 10 && !release; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 250));
      release = await getRelease();
    }
  }
  if (!release || !Array.isArray(release.assets)) throw new Error('Release assets unavailable through GitHub API');

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexmemory-release-assets-'));
  try {
    const existing = new Map(release.assets.map(asset => [asset.name, asset]));
    if (release.immutable && (!existing.has(name) || !existing.has(checksumName))) {
      throw new Error('Published release is immutable and missing required assets; publish a new version instead');
    }
    let expectedHash = hashFile(vsix);
    if (existing.has(name)) {
      gh(['release', 'download', tag, '--dir', temp, '--pattern', name]);
      const downloaded = path.join(temp, name);
      if (!fs.statSync(downloaded).size) throw new Error('Existing VSIX asset is empty');
      expectedHash = hashFile(downloaded);
    } else {
      gh(['release', 'upload', tag, vsix]);
    }

    const expectedChecksum = checksum(expectedHash, name);
    let updateChecksum = !existing.has(checksumName);
    if (!updateChecksum) {
      gh(['release', 'download', tag, '--dir', temp, '--pattern', checksumName]);
      updateChecksum = fs.readFileSync(path.join(temp, checksumName), 'utf8') !== expectedChecksum;
    }
    if (updateChecksum) {
      if (release.immutable) throw new Error('Published release is immutable and its checksum cannot be replaced');
      const uploadDir = path.join(temp, 'upload');
      fs.mkdirSync(uploadDir);
      const uploadFile = path.join(uploadDir, checksumName);
      fs.writeFileSync(uploadFile, expectedChecksum);
      const args = ['release', 'upload', tag, uploadFile];
      if (existing.has(checksumName)) args.push('--clobber');
      gh(args);
    }

    release = await getRelease();
    if (!release || !Array.isArray(release.assets)) throw new Error('Release assets unavailable through GitHub API');
    for (const assetName of [name, checksumName]) {
      const asset = release.assets.find(item => item.name === assetName);
      if (!asset || asset.state !== 'uploaded' || !(asset.size > 0)) {
        throw new Error(`Release asset missing or incomplete: ${assetName}`);
      }
    }
    const verifyDir = path.join(temp, 'verify');
    fs.mkdirSync(verifyDir);
    gh(['release', 'download', tag, '--dir', verifyDir, '--pattern', name, '--pattern', checksumName]);
    if (hashFile(path.join(verifyDir, name)) !== expectedHash ||
        fs.readFileSync(path.join(verifyDir, checksumName), 'utf8') !== expectedChecksum) {
      throw new Error('Downloaded release assets failed SHA256 verification');
    }
    if (release.draft) {
      gh(['release', 'edit', tag, '--draft=false']);
      for (let attempt = 0; attempt < 10; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        release = await getRelease();
        if (release && !release.draft && Array.isArray(release.assets)) break;
      }
      if (!release || release.draft || !Array.isArray(release.assets) ||
          ![name, checksumName].every(assetName => release.assets.some(item =>
            item.name === assetName && item.state === 'uploaded' && item.size > 0))) {
        throw new Error('Published release or its assets could not be verified through GitHub API');
      }
    }
    console.log(`Verified release assets: ${name}, ${checksumName}`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function getReleaseFromApi({ base, repository, tag, token, fetchImpl = fetch }) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'NexMemory-release'
  };
  const response = await fetchImpl(`${base}/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`, { headers });
  if (response.status !== 404) {
    if (!response.ok) throw new Error(`GitHub release API returned HTTP ${response.status}`);
    return response.json();
  }
  for (let page = 1; ; page++) {
    const drafts = await fetchImpl(`${base}/repos/${repository}/releases?per_page=100&page=${page}`, { headers });
    if (!drafts.ok) throw new Error(`GitHub releases API returned HTTP ${drafts.status}`);
    const items = await drafts.json();
    if (!Array.isArray(items)) throw new Error('GitHub releases API returned invalid data');
    const found = items.find(item => item.draft === true && item.tag_name === tag);
    if (found) return found;
    if (items.length < 100) return null;
  }
}

async function main() {
  const { VERSION: version, TAG: tag, GITHUB_REPOSITORY: repository, GH_TOKEN: token } = process.env;
  if (!version || !tag || !repository || !token || !/^[^/]+\/[^/]+$/.test(repository)) {
    throw new Error('VERSION, TAG, GITHUB_REPOSITORY and GH_TOKEN are required');
  }
  const base = process.env.GITHUB_API_URL || 'https://api.github.com';
  const getRelease = () => getReleaseFromApi({ base, repository, tag, token });
  await publishRelease({
    version,
    tag,
    getRelease,
    gh: args => execFileSync('gh', args, { stdio: 'inherit' }),
    artifactDir: path.resolve('artifacts')
  });
}

if (require.main === module) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

module.exports = { publishRelease, getReleaseFromApi };
