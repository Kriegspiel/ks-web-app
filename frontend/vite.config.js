import { createHash } from 'node:crypto'
import { milestones } from '../../ks-content/binary/achievements/render.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, searchForWorkspaceRoot } from 'vite'
import react from '@vitejs/plugin-react'

const workspaceDirectory = searchForWorkspaceRoot(process.cwd())
const sharedFooterDirectory = path.resolve(process.cwd(), '../../ks-content/site/footer')
const sharedFooterRealDirectory = fs.realpathSync(sharedFooterDirectory)

// Publish exactly the manifest's WebPs and the shared milestones. Keep the
// previous directory available to tabs open during a deployment.
const badgeDirectory = path.resolve(process.cwd(), '../../ks-content/binary/achievements')
const manifest = JSON.parse(fs.readFileSync(path.join(badgeDirectory, 'manifest.json')))
const media = new Map()
const revision = createHash('sha256')
for (const file of [
  ...Object.values(manifest).flatMap(({file}) => ['artwork/' + file, 'thumbnails/' + file]),
  ...milestones.slice(1).map(level => 'overlays/' + level + '.svg'),
]) {
  if (!/^(?:(?:artwork|thumbnails)\/[a-z-]+\/[a-z0-9-]+\.webp|overlays\/\d+\.svg)$/.test(file)) throw Error('Bad achievement path')
  const source = fs.readFileSync(path.join(badgeDirectory, file))
  revision.update(file).update(source)
  media.set(file, source)
}
const prefix = 'assets/achievements-' + revision.digest('hex').slice(0, 12) + '/'
const badges = {
  name: 'achievement-artwork',
  generateBundle() {
    for (const [name, source] of media) this.emitFile({ type: 'asset', fileName: prefix + name, source })
  },
  configureServer(server) {
    server.middlewares.use('/' + prefix, (req, res, next) => {
      const name = req.url.slice(1)
      if (!media.has(name)) return next()
      res.setHeader('Content-Type', name.endsWith('.svg') ? 'image/svg+xml' : 'image/webp')
      res.end(media.get(name))
    })
  },
}

export default defineConfig({
  define: { __SENTRY_DEBUG__: false, 'import.meta.env.BADGE_ROOT': JSON.stringify('/' + prefix) },
  plugins: [react(), badges],
  build: {
    // All routes ship in the entry. The optional Markdown module has no
    // additional dependencies to preload, so no browser shim is needed.
    modulePreload: { polyfill: false },
    minify: "terser",
    terserOptions: {
      // Vite targets Safari 16.4 and later. Skip legacy scoping workarounds
      // and inline only simple functions to keep the eager bundle small.
      safari10: false,
      compress: { passes: 3, inline: 1 },
      // Keep Terser's notices, but leave Vitest's coverage directives in the test build.
      format: { comments: /@copyright|@lic|@cc_on|^\**!|^(?!\s*v8 ignore).*@preserve/is },
    },
    // Let browsers cache the board SVGs apart from the main JS and the achievement artwork.
    assetsInlineLimit: 0,
    manifest: true,
    // Open tabs may request older route chunks after the next deployment.
    emptyOutDir: false,
  },
  server: {
    allowedHosts: ['app.kriegspiel.org'],
    fs: {
      allow: [workspaceDirectory, badgeDirectory, fs.realpathSync(badgeDirectory), sharedFooterDirectory, sharedFooterRealDirectory],
    },
    proxy: {
      '/api': 'http://localhost:8000',
    },
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: ['app.kriegspiel.org'],
  },
})
