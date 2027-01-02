const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const watch = process.argv.includes('--watch');
const options = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: true,
  minify: false
};

async function build() {
  if (watch) {
    const context = await esbuild.context(options);
    fs.copyFileSync(
      path.join(__dirname, 'src', 'mcp', 'nexmemory-mcp-bridge.cjs'),
      path.join(__dirname, 'dist', 'nexmemory-mcp-bridge.cjs')
    );
    await context.watch();
    console.log('NexMemory Watch-Modus aktiv');
  } else {
    await esbuild.build(options);
    fs.copyFileSync(
      path.join(__dirname, 'src', 'mcp', 'nexmemory-mcp-bridge.cjs'),
      path.join(__dirname, 'dist', 'nexmemory-mcp-bridge.cjs')
    );
    console.log('NexMemory Build erstellt');
  }
}

build().catch(() => process.exit(1));
