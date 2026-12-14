import type { Terminal } from '@xterm/xterm'
import type { FitAddon } from '@xterm/addon-fit'
import type { Agent } from '../../../../packages/protocol'
import type { Editor } from '../editor'
import { $, active, button, click, icon } from '../ui'

type Console = { terminal: Terminal; fit: FitAddon; element: HTMLElement; running: boolean }
const names = { codex: 'Codex', claude: 'Claude Code' }

export class TerminalPanel {
  private selected: Agent = 'codex'
  private consoles = new Map<Agent, Console>()
  private container = $('shell')
  private launching = false
  constructor(
    private editor: Editor,
    permissions: () => void,
  ) {
    this.container.innerHTML = `
      <div class="line terminal-actions">
        <button id="codex">Codex</button><button id="claude">Claude Code</button>
        <div class="spacer"></div>
        <button id="terminalAccess" title="MCP permissions">${icon('ShieldCheck')}</button>
        <button id="stopCli" title="Stop this session">${icon('Square', 13)}</button>
      </div>
      <div id="terminalBody">
        <section id="terminalStart">
          ${icon('SquareTerminal', 30)}
          <h2 id="cliName"></h2>
          <p>Run your installed CLI with a live MCP connection to this project.</p>
          <button id="launch" class="primary"></button>
          <p class="small">The CLI uses your local account and its own permissions. Prompts and tool results may go to its provider.</p>
        </section>
      </div>
      <div class="line terminal-status"><span id="shellStatus"></span><div class="spacer"></div><span id="shellAccess"></span></div>`
    click('terminalAccess', permissions)
    click('codex', () => this.select('codex'))
    click('claude', () => this.select('claude'))
    click('stopCli', () => editor.api.shellStop(this.selected))
    click('launch', () => this.start())
    editor.api.onShell((event) => {
      const session = this.consoles.get(event.agent)
      if (!session) return
      if (event.data) session.terminal.write(event.data)
      if (event.exit !== undefined) {
        session.running = false
        session.terminal.writeln(`\r\n[Session ended · ${event.exit}]`)
        this.update()
      }
    })
    editor.onRender(() => this.update())
    new ResizeObserver(() => this.layout()).observe($('terminalBody'))
    this.update()
  }
  select(agent: Agent = this.selected) {
    this.selected = agent
    this.update()
    requestAnimationFrame(() => {
      this.layout()
      this.consoles.get(agent)?.terminal.focus()
    })
  }
  private layout() {
    const session = this.consoles.get(this.selected)
    if (session && session.element.clientWidth > 32 && session.element.clientHeight > 32) session.fit.fit()
  }
  private update() {
    const session = this.consoles.get(this.selected)
    const running = !!session?.running
    for (const key of ['codex', 'claude'] as const) {
      const current = this.consoles.get(key)
      if (current) current.element.hidden = key !== this.selected
      active(key, key === this.selected)
      $(key).classList.toggle('running', !!current?.running)
    }
    $('terminalStart').hidden = !!session
    $('cliName').textContent = names[this.selected]
    $('launch').innerHTML = icon('Play', 13) + 'Start ' + names[this.selected]
    button('launch').disabled = this.launching
    const restart = $('restart')
    if (restart) restart.remove()
    if (session && !running) {
      const el = document.createElement('button')
      el.id = 'restart'
      el.className = 'outline'
      el.textContent = 'Restart ' + names[this.selected]
      this.container.insertBefore(el, this.container.lastElementChild)
      click('restart', () => this.start())
    }
    button('stopCli').disabled = !running
    $('shellStatus').textContent = running ? 'Connected · PTY' : session ? 'Session ended' : 'Ready'
    $('shellAccess').textContent =
      'MCP · ' +
      (this.editor.state.allowEdits ? 'Edits' : 'Preview') +
      (this.editor.state.audioSharing ? ' + WAV' : '')
  }
  private async start() {
    if (this.launching) return
    const name = this.selected
    if (this.consoles.get(name)?.running) return
    this.launching = true
    this.update()
    const project = this.editor.project.id
    try {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
        import('@xterm/xterm/css/xterm.css'),
      ])
      if (this.editor.project.id !== project) return
      const old = this.consoles.get(name)
      if (old) {
        old.terminal.dispose()
        old.element.remove()
      }
      const element = document.createElement('div')
      element.className = 'terminal-view'
      $('terminalBody').append(element)
      const terminal = new Terminal({
        fontSize: 12,
        fontFamily: '"SF Mono", Menlo, Consolas, monospace',
        lineHeight: 1.24,
        cursorBlink: true,
        scrollback: 4000,
        allowProposedApi: false,
        allowTransparency: false,
        theme: {
          background: '#101113',
          foreground: '#e0e4e8',
          cursor: '#69e6bd',
          selectionBackground: '#356354',
          green: '#6ce9b9',
          cyan: '#67cfe4',
          blue: '#93b7f9',
          red: '#ff8293',
          yellow: '#f3c882',
        },
      })
      const fit = new FitAddon()
      const session = { terminal, element, fit, running: true }
      this.consoles.set(name, session)
      terminal.loadAddon(fit)
      terminal.open(element)
      this.update()
      this.layout()
      terminal.onData((data) => {
        if (session.running) this.editor.api.shellInput(name, data)
      })
      terminal.onResize(({ cols, rows }) => {
        if (session.running) this.editor.api.shellResize(name, cols, rows)
      })
      try {
        await this.editor.api.shellStart(name, terminal.cols, terminal.rows)
        if (this.selected === name) terminal.focus()
      } catch (e) {
        terminal.dispose()
        element.remove()
        this.consoles.delete(name)
        throw e
      }
    } finally {
      this.launching = false
      this.update()
    }
  }
}
