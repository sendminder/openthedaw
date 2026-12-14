import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from '../../../../packages/protocol'
import { cliEnvironment } from '../cli'

export function argumentsFor(agent: Agent) {
  return agent === 'codex'
    ? [
        'exec',
        '--sandbox',
        'read-only',
        '--skip-git-repo-check',
        '--ephemeral',
        '--ignore-user-config',
        '--disable',
        'shell_tool',
        '--disable',
        'unified_exec',
        '--disable',
        'apps',
        '--disable',
        'plugins',
        '-c',
        'web_search="disabled"',
        '--color',
        'never',
        '-',
      ]
    : [
        '--print',
        '--output-format',
        'text',
        '--tools',
        '',
        '--strict-mcp-config',
        '--no-chrome',
        '--setting-sources',
        '',
        '--disable-slash-commands',
        '--no-session-persistence',
        '--permission-mode',
        'dontAsk',
      ]
}

// This is a one-shot planner. It never receives the studio MCP connection.
// The song and prompt travel on stdin, never in the command line or a shell.
export async function requestPlan(agent: Agent, prompt: string, signal: AbortSignal) {
  const { path, env } = cliEnvironment(agent, false)
  const name = agent === 'codex' ? 'Codex' : 'Claude Code'
  const cwd = await mkdtemp(join(tmpdir(), 'otd-plan-'))
  try {
    signal.throwIfAborted()
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(path, argumentsFor(agent), {
        cwd,
        env,
        windowsHide: true,
        stdio: 'pipe',
        shell: false,
        detached: process.platform !== 'win32',
      })
      let out = '',
        diagnostic = '',
        failure: Error | undefined
      const stop = (message: string) => {
        if (failure) return
        failure = new Error(message)
        if (!child.pid) return
        // The Codex npm launcher may itself have started a native child.
        try {
          if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
          else child.kill()
        } catch {
          child.kill()
        }
      }
      const timeout = setTimeout(() => stop(name + ' took too long. Your project is unchanged.'), 90000)
      const cancel = () => stop('Planning cancelled.')
      signal.addEventListener('abort', cancel, { once: true })
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        if (failure) return
        out += chunk
        if (out.length > 256 * 1024) stop(name + ' returned too much data. Try a smaller edit.')
      })
      child.stderr.on('data', (chunk: string) => {
        diagnostic = (diagnostic + chunk).slice(-2048)
      })
      child.on('error', () => stop('Could not start ' + name + '. Check the CLI installation.'))
      child.stdin.on('error', () => {})
      child.on('close', (code) => {
        clearTimeout(timeout)
        signal.removeEventListener('abort', cancel)
        if (failure) return reject(failure)
        if (code !== 0 || !out.trim()) {
          const detail = /unrecognized|unexpected argument|unknown (?:flag|option)|invalid option/i.test(
            diagnostic,
          )
            ? 'Update the CLI and try again.'
            : 'Check CLI sign-in and connectivity.'
          return reject(new Error(name + ' did not return an edit. ' + detail))
        }
        resolve(out)
      })
      child.stdin.end(prompt)
    })
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}
