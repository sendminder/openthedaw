import './build-icons.mjs'
import { build as bundle } from 'esbuild'
import { build as vite } from 'vite'
import { chmod, access } from 'node:fs/promises'
import { resolve } from 'node:path'

if (process.platform === 'darwin') {
  // npm archives can lose the execute bit on node-pty's macOS helper.
  for (const dir of ['prebuilds/darwin-' + process.arch, 'build/Release']) {
    const path = resolve('node_modules/node-pty', dir, 'spawn-helper')
    if (
      await access(path).then(
        () => true,
        () => false,
      )
    )
      await chmod(path, 0o755)
  }
}
await bundle({
  entryPoints: {
    main: 'apps/desktop/main/index.ts',
    preload: 'apps/desktop/preload/index.ts',
    mcp: 'packages/mcp/stdio.ts',
  },
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', 'node-pty'],
  logLevel: 'info',
})
await vite({
  root: resolve('apps/desktop/renderer'),
  base: './',
  build: {
    outDir: resolve('dist/ui'),
    emptyOutDir: true,
    target: 'chrome140',
    sourcemap: false,
  },
})
