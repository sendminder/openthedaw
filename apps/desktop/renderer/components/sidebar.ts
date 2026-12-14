import type { Editor } from '../editor'
import { $, active, click, icon } from '../ui'
import { Assistant } from './assistant'
import { TerminalPanel } from './terminal'

export class Sidebar {
  private terminal: TerminalPanel
  constructor(editor: Editor) {
    const assistant = new Assistant(editor)
    this.terminal = new TerminalPanel(editor, () => assistant.permissions())
    click('panel', () => this.show($('sidebar').hidden))
    click('expand', () => {
      const large = $('sidebar').classList.toggle('large')
      $('expand').innerHTML = icon(large ? 'Minimize2' : 'Maximize2')
    })
    click('assistant', () => this.select('assistant'))
    click('terminal', () => this.select('terminal'))
    editor.onView((v) => {
      if (v.panel === 'assistant' || v.panel === 'terminal') this.select(v.panel)
    })
    const small = matchMedia('(max-width:1030px)')
    if (small.matches) this.show(false)
    small.addEventListener('change', (e) => {
      if (e.matches) this.show(false)
    })
  }
  private show(visible: boolean) {
    $('sidebar').hidden = !visible
    active('panel', visible)
  }
  private select(panel: 'assistant' | 'terminal') {
    this.show(true)
    const shell = panel === 'terminal'
    $('assistant').classList.toggle('current', !shell)
    $('terminal').classList.toggle('current', shell)
    $('chat').hidden = shell
    $('shell').hidden = !shell
    if (shell) this.terminal.select()
  }
}
