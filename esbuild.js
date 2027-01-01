const esbuild = require('esbuild');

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
    await context.watch();
    console.log('NexMemory Watch-Modus aktiv');
  } else {
    await esbuild.build(options);
    console.log('NexMemory Build erstellt');
  }
}

build().catch(() => process.exit(1));
