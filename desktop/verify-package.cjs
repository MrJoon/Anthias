const { accessSync, readFileSync } = require('node:fs')
const { join } = require('node:path')

module.exports = function verifyPackage({ appOutDir, electronPlatformName, packager }) {
  const macApp = packager.appInfo.productFilename + '.app'
  const resources = electronPlatformName === 'darwin'
    ? join(appOutDir, macApp, 'Contents', 'Resources')
    : join(appOutDir, 'resources')

  for (const folder of ['server', 'npm']) {
    const root = join(resources, folder)
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      try {
        accessSync(join(root, 'node_modules', name, 'package.json'))
      } catch (cause) {
        throw new Error(`The packaged ${folder} is missing its ${name} dependency.`, { cause })
      }
    }
  }

  const serverRoot = join(resources, 'server')
  const requiredFiles = [
    'server.js',
    'start.mjs',
    'bootstrap.mjs',
    'local-auth.js',
    'providers.js',
    'tunnel.js',
    'public/language.js',
    'server/platform/platform.js',
    'server/ai/provider-slots.js',
    'server/files/uploads.js',
    'server/files/attachments.js',
    'server/files/office-text.js',
    'server/files/pdf-text.js',
    'server/files/pdf-text-worker.js',
    'server/design/design.js',
    'server/design/design-board.js',
    'server/design/design-render.js',
    'server/notify/webhooks.js',
    'server/notify/slack-access.js',
    'server/notify/notify-language.js',
    'server/notify/talk-notify.js',
    'server/notify/phone.js',
  ]
  for (const rel of requiredFiles) {
    try {
      accessSync(join(serverRoot, rel))
    } catch (cause) {
      throw new Error(`The packaged server is missing ${rel}.`, { cause })
    }
  }
}
