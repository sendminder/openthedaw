import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const { name, version, description, productName, license, main, dependencies, devDependencies } = JSON.parse(
  await readFile('package.json', 'utf8'),
)
const { platform, arch } = process
const mac = platform === 'darwin'
const target = platform + '-' + arch
const stage = await mkdtemp(resolve('.build/package-'))
try {
  await writeFile(
    join(stage, 'package.json'),
    JSON.stringify({ name, version, description, productName, license, main, dependencies }),
  )
  // A positive list keeps development builds, test plugins and local sessions out of the product.
  for (const file of [
    'LICENSE',
    'LUCIDE-LICENSE',
    'dist/main.cjs',
    'dist/mcp.cjs',
    'dist/preload.cjs',
    'dist/bin',
    'dist/ui',
    'dist/icons/app.png',
  ]) {
    await cp(file, join(stage, file), { recursive: true })
  }
  if (platform === 'win32') await copyFile('dist/icons/app.ico', join(stage, 'dist/icons/app.ico'))
  const pty = 'node_modules/node-pty'
  const binary = existsSync(join(pty, 'prebuilds', target)) ? 'prebuilds/' + target : 'build/Release'
  for (const item of ['LICENSE', 'package.json', 'lib', binary]) {
    await cp(join(pty, item), join(stage, pty, item), {
      recursive: true,
      filter: (file) => !/\.(test\.js|map|pdb)$/.test(file),
    })
  }
  const licenses = join(stage, 'licenses')
  await mkdir(licenses, { recursive: true })
  for (const dep of ['@modelcontextprotocol/sdk', '@xterm/xterm', '@xterm/addon-fit', 'zod', 'lucide']) {
    const dir = join('node_modules', dep)
    const licenseFile = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].map((f) => join(dir, f)).find(existsSync)
    if (licenseFile) await copyFile(licenseFile, join(licenses, dep.replace('/', '-') + '.txt'))
  }
  const juce = [
    '.build/deps/JUCE-9.0.7',
    '.build/native/_deps/juce-src',
    process.env.FETCHCONTENT_SOURCE_DIR_JUCE,
  ]
    .filter(Boolean)
    .map((p) => join(p, 'LICENSE.md'))
    .find(existsSync)
  if (juce) await copyFile(juce, join(licenses, 'JUCE.md'))
  const [result] = await packager({
    dir: stage,
    out: resolve('release', version),
    name: productName,
    platform,
    arch,
    appBundleId: 'org.openthedaw.studio',
    appVersion: version,
    icon: resolve('dist/icons/app.' + (mac ? 'icns' : platform === 'win32' ? 'ico' : 'png')),
    electronVersion: devDependencies.electron,
    overwrite: true,
    prune: false,
    asar: false,
    extendInfo: {
      NSMicrophoneUsageDescription:
        'Record audio from your selected input into a new track when you press Record.',
    },
    osxSign: false,
    osxNotarize: false,
  })
  if (mac) {
    const app = join(result, productName + '.app')
    // This is only for a local development bundle. Distribution requires an Apple signing identity.
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
    execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  }
  console.log('Ready at ' + result)
} finally {
  await rm(stage, { recursive: true, force: true })
}
