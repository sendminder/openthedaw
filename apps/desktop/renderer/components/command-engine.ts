import type { Agent } from '../../../../packages/protocol'
import { id } from '../../../../packages/model/project'
import type { Editor } from '../editor'
import { $, active, button, click, close, icon, open, report } from '../ui'

const names = { local: 'Local commands', codex: 'Codex', claude: 'Claude Code' }
type Mode = keyof typeof names

export class CommandEngine {
  private mode: Mode = 'local'
  private prompt = $<HTMLTextAreaElement>('prompt')
  private job?: string
  constructor(private editor: Editor) {
    click('mode', () => this.settings())
  }
  get local() {
    return this.mode === 'local'
  }
  reset() {
    this.select('local')
  }
  private select(mode: Mode) {
    this.mode = mode
    this.prompt.dispatchEvent(new Event('input'))
    $('modeName').textContent = names[mode]
    $('mode').classList.toggle('external', !this.local)
    $('agentInfo').hidden = this.local
    $('agentInfo').textContent = this.local ? '' : names[mode] + ' CLI · Text and song data'
    this.prompt.placeholder = this.local
      ? 'Try “More funky” or “Remove track”'
      : 'Describe the sound or change you want'
    $('submit').title = this.local ? 'Preview' : 'Send to ' + names[mode] + ' for a preview'
    $('submit').setAttribute('aria-label', $('submit').title)
  }
  settings(draft?: string) {
    const { audioSharing, allowEdits } = this.editor.state
    open(
      'Assistant settings',
      `<strong>Interpret commands with</strong>
      <div class="pick-mode engine-list">
      <button id="engine-local">Offline</button><button id="engine-codex">Codex</button><button id="engine-claude">Claude Code</button>
      </div>
      <p class="settings-note">Offline commands work in English and Korean. Try “Merge tracks 1 and 2”, “Make Bass funkier” or “Remove track”. Type “help” for examples.</p>
      <p class="settings-note">Codex and Claude Code use the CLI signed in on this computer. When you send, your request, channel names, mix, clip timing and up to 256 notes from the selected clip can go to its provider. No audio is attached. Account usage may apply. Review edits before applying.</p>
      <button class="choice" id="goToTerminal">${icon('SquareTerminal')}Open interactive terminal</button>
      <hr><strong>MCP access for this project</strong>
      <p class="settings-note">Connected tools can inspect the song, change the view, request previews and measure levels. Permissions and command mode reset for each project.</p>
      <button class="grant" id="allowEdits">Apply and undo edits<span>${allowEdits ? 'On' : 'Off'}</span></button>
      <button class="grant" id="audioSharing">Share WAV previews<span>${audioSharing ? 'On' : 'Off'}</span></button>`,
    )
    for (const mode of Object.keys(names) as Mode[]) {
      const key = 'engine-' + mode
      active(key, this.mode === mode)
      button(key).disabled = Boolean(this.job)
      click(key, () => {
        this.select(mode)
        close()
        if (draft) {
          this.prompt.value = draft
          this.prompt.dispatchEvent(new Event('input'))
        }
        this.prompt.focus()
      })
    }
    active('allowEdits', allowEdits)
    active('audioSharing', audioSharing)
    click('goToTerminal', () => {
      close()
      button('terminal').click()
    })
    for (const [key, scope] of [
      ['audioSharing', 'audio'],
      ['allowEdits', 'edit'],
    ] as const) {
      click(key, async () => {
        button(key).disabled = true
        await this.editor.api.consent(scope, !this.editor.state[key])
        if ($(key)) this.settings(draft)
      })
    }
  }
  async plan(text: string, host: HTMLElement) {
    if (this.mode === 'local') throw new Error('Select an agent to plan this edit.')
    const agent: Agent = this.mode
    const requestId = id()
    const selection = this.editor.selection()
    this.job = requestId
    host.textContent = 'Planning with ' + names[agent] + '…'
    const stop = document.createElement('button')
    stop.id = 'stopPlanning'
    stop.className = 'outline'
    stop.textContent = 'Cancel'
    stop.onclick = () => {
      stop.disabled = true
      void this.editor.api.cancelPlan(requestId).catch(report)
    }
    host.append(stop)
    $('messages').scrollTop = $('messages').scrollHeight
    try {
      const proposal = await this.editor.api.plan({ text, requestId, agent, selection })
      if (stop.disabled) throw new Error('Planning cancelled.')
      const { projectId, revision } = this.editor.selection()
      if (selection.projectId !== projectId || selection.revision !== revision || this.editor.locked)
        throw new Error('The project changed while planning. No edit was made.')
      return proposal
    } finally {
      this.job = undefined
      stop.remove()
    }
  }
}
