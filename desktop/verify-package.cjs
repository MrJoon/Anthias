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
    'desktop/tunnel.mjs',
    'public/language.js',
    'server/app.js',
    'server/state.js',
    'server/routes/design.js',
    'server/routes/jobs.js',
    'server/routes/projects.js',
    'server/routes/remote.js',
    'server/routes/settings.js',
    'server/routes/state.js',
    'server/routes/talk.js',
    'server/routes/uploads.js',
    'server/platform/platform.js',
    'server/ai/provider-slots.js',
    'server/ai/providers.js',
    'server/ai/quota.js',
    'server/ai/usage.js',
    'server/ai/usage-estimate.js',
    'server/ai/local-usage.js',
    'server/ai/catalog.js',
    'server/ai/metrics.js',
    'server/ai/savings.js',
    'server/ai/exhaustion.js',
    'server/memory/memory.js',
    'server/memory/session-memory.js',
    'server/talk/talk.js',
    'server/talk/discuss.js',
    'server/talk/council-call.js',
    'server/remote/devices.js',
    'server/remote/local-auth.js',
    'server/remote/tunnel.js',
    'server/remote/cloudflared.js',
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
    'server/projects/workspace.js',
    'server/projects/management.js',
    'server/projects/explorer.js',
    'server/projects/delivery.js',
    'server/projects/devtools.js',
    'server/projects/hub.js',
    'server/projects/screens.js',
    'server/projects/preview-patch.js',
    'server/review/verify.js',
    'server/review/review-fix.js',
    'server/review/review-input.js',
    'server/review/review-validation.js',
    'server/jobs/workflow.js',
    'server/jobs/runner.js',
    'server/jobs/queue.js',
    'server/jobs/slots.js',
    'server/jobs/autonomy.js',
    'server/jobs/failure-guidance.js',
    'server/jobs/restart.js',
  ]
  for (const rel of requiredFiles) {
    try {
      accessSync(join(serverRoot, rel))
    } catch (cause) {
      throw new Error(`The packaged server is missing ${rel}.`, { cause })
    }
  }
}
