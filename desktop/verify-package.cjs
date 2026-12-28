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
}
