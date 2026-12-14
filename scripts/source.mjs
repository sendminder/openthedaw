import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { basename, delimiter, join, resolve } from 'node:path'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const name = pkg.productName + '-' + pkg.version
const target = resolve('release', name + '-source.zip')
const tools = resolve('.build/tools/cmake', process.platform === 'win32' ? 'Scripts' : 'bin')
await mkdir('release', { recursive: true })
await mkdir('.build', { recursive: true })
const stage = await mkdtemp(resolve('.build/source-'))
try {
  for (const item of [
    'apps',
    'assets',
    'docs',
    'engine',
    'packages',
    'scripts',
    'tests',
    '.clang-format',
    '.gitignore',
    '.gitattributes',
    '.prettierrc.json',
    '.prettierignore',
    'README.md',
    'LICENSE',
    'LUCIDE-LICENSE',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
  ]) {
    await cp(item, join(stage, name, item), {
      recursive: true,
      filter: (file) => basename(file) !== '.DS_Store',
    })
  }
  execFileSync('cmake', ['-E', 'tar', 'cf', target, '--format=zip', name], {
    cwd: stage,
    stdio: 'inherit',
    env: { ...process.env, PATH: tools + delimiter + process.env.PATH },
  })
  console.log('Source archive at ' + target)
} finally {
  await rm(stage, { recursive: true, force: true })
}
