import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, copyFileSync, cpSync, renameSync } from 'node:fs'
import { resolve, join, delimiter } from 'node:path'
const fixtures = process.argv.includes('--fixtures')
const windows = process.platform === 'win32'
const tools = resolve('.build/tools/cmake', windows ? 'Scripts' : 'bin')
const env = {
  ...process.env,
  PATH: tools + delimiter + process.env.PATH,
  CMAKE_BUILD_PARALLEL_LEVEL: process.env.CMAKE_BUILD_PARALLEL_LEVEL || '3',
}
function run(...args) {
  const p = spawnSync('cmake', args, { stdio: 'inherit', env })
  if (p.error) throw new Error('Install CMake 3.24+ on PATH. See README.md', { cause: p.error })
  if (p.status !== 0) process.exit(p.status || 1)
}
const build = resolve('.build/native')
const juce = resolve('.build/deps/JUCE-9.0.7')
const configure = [
  '-S',
  'engine',
  '-B',
  build,
  '-DCMAKE_BUILD_TYPE=Release',
  '-DOTD_TEST_PLUGIN=' + (fixtures ? 'ON' : 'OFF'),
]
if (existsSync(join(juce, 'CMakeLists.txt'))) configure.push('-DFETCHCONTENT_SOURCE_DIR_JUCE=' + juce)
if (
  !windows &&
  !existsSync(join(build, 'CMakeCache.txt')) &&
  spawnSync('ninja', ['--version'], { env }).status === 0
)
  configure.push('-G', 'Ninja')
run(...configure)
run(
  '--build',
  build,
  '--config',
  'Release',
  '--target',
  'otd-engine',
  ...(fixtures ? ['OTDTestGain_VST3'] : []),
)
mkdirSync('dist/bin', { recursive: true })
const executable = windows ? 'otd-engine.exe' : 'otd-engine'
copyFileSync(
  join(build, 'otd-engine_artefacts', 'Release', executable),
  join('dist/bin', executable + '.new'),
)
renameSync(join('dist/bin', executable + '.new'), join('dist/bin', executable))
if (fixtures)
  cpSync(
    join(build, 'OTDTestGain_artefacts', 'Release', 'VST3', 'OTD Test Gain.vst3'),
    '.build/OTD Test Gain.vst3',
    { recursive: true },
  )
