import { homedir } from 'node:os'
import { accessSync, constants } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import type { Agent } from '../../../packages/protocol'

export function cliEnvironment(agent: Agent, interactive: boolean) {
  const dirs = [
    ...(process.env.PATH || '').split(delimiter),
    join(homedir(), '.local', 'bin'),
    ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin']),
  ].filter(isAbsolute)
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: dirs.join(delimiter) }
  for (const key of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'CLAUDECODE', 'OTD_TEST_ROOT']) delete env[key]
  if (interactive) env.COLORTERM = 'truecolor'
  const extensions = process.platform === 'win32' ? (interactive ? ['.exe', '.cmd'] : ['.exe']) : ['']
  // A missing fixture must never fall through to the user's signed-in CLI.
  const search = process.env.OTD_TEST_ROOT ? [join(process.env.OTD_TEST_ROOT, 'bin')] : dirs
  for (const dir of search)
    for (const extension of extensions) {
      const path = join(dir, agent + extension)
      try {
        accessSync(path, constants.X_OK)
        return { path, env }
      } catch {
        // Continue searching absolute entries on PATH.
      }
    }
  throw new Error(
    (agent === 'codex' ? 'Codex' : 'Claude Code') +
      ' CLI was not found. Install the executable, sign in, then reopen OpenTheDAW.',
  )
}
