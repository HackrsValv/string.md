import { mkdirSync, copyFileSync } from 'node:fs'
import { build } from 'esbuild'
mkdirSync('dist', { recursive: true })
copyFileSync('index.html', 'dist/index.html')
copyFileSync('../style.css', 'dist/style.css')
await build({
  entryPoints: ['app.mjs'],
  bundle: true,
  outfile: 'dist/bundle.js',
})
