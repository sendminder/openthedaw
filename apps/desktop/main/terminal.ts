import { cliEnvironment } from './cli'
import { mkdirSync } from 'node:fs'
import type { IPty } from 'node-pty'
import type { Agent, TerminalMessage } from '../../../packages/protocol'

export function cliCommand(agent: Agent, adapter: string, connection: string, exe = process.execPath) {
  // Both configurations apply only to the process launched here, never the user's global config.
  const info = { command: exe, args: [adapter, connection], env: { ELECTRON_RUN_AS_NODE: '1' } }
  if (agent === 'claude') return ['--mcp-config', JSON.stringify({ mcpServers: { openthedaw: info } })]
  return [
    '-c',
    'mcp_servers.openthedaw={command=' +
      JSON.stringify(info.command) +
      ',args=' +
      JSON.stringify(info.args) +
      ',env={ELECTRON_RUN_AS_NODE="1"}}',
  ]
}

export class Terminals {
  private active = new Map<Agent, IPty>()
  constructor(
    private directory: string,
    private adapter: string,
    private descriptor: string,
    private emit: (event: TerminalMessage) => void,
  ) {}
  async start(agent: Agent, cols: number, rows: number) {
    if (this.active.has(agent)) return
    const { path, env } = cliEnvironment(agent, true)
    const { spawn } = await import('node-pty')
    mkdirSync(this.directory, { recursive: true })
    const args = cliCommand(agent, this.adapter, this.descriptor)
    const cmd = path.endsWith('.cmd')
    if (this.active.has(agent)) return
    const term = spawn(cmd ? 'cmd.exe' : path, cmd ? ['/d', '/c', path, ...args] : args, {
      cwd: this.directory,
      name: 'xterm-256color',
      cols,
      rows,
      env,
    })
    this.active.set(agent, term)
    term.onData((data) => this.emit({ agent, data }))
    term.onExit(({ exitCode }) => {
      if (this.active.get(agent) === term) {
        this.active.delete(agent)
        this.emit({ agent, exit: exitCode })
      }
    })
  }
  input(agent: Agent, data: string) {
    this.active.get(agent)?.write(data)
  }
  resize(agent: Agent, cols: number, rows: number) {
    this.active.get(agent)?.resize(cols, rows)
  }
  stop(agent: Agent) {
    const term = this.active.get(agent)
    if (!term) return
    this.active.delete(agent)
    term.kill()
    this.emit({ agent, exit: 0 })
  }
  close() {
    for (const key of this.active.keys()) this.stop(key)
  }
}
