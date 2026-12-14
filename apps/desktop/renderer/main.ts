import './styles/base.css'
import './styles/toolbar.css'
import './styles/timeline.css'
import './styles/rack.css'
import './styles/piano.css'
import './styles/sidebar.css'
import './styles/commands.css'
import './styles/small.css'
import './styles/studio.css'
import { Editor } from './editor'
import { Timeline } from './components/timeline'
import { PianoRoll } from './components/piano'
import { Rack } from './components/rack'
import { Sidebar } from './components/sidebar'
import { Library } from './components/library'
import { ProjectFiles } from './components/files'
import { Transport } from './components/transport'
import { button, initIcons, modal, report } from './ui'

initIcons()
window.addEventListener('unhandledrejection', (e) => report(e.reason))
const api = window.studio
const editor = new Editor(api, await api.state())
const rack = new Rack(editor)
const piano = new PianoRoll(editor)
const files = new ProjectFiles(editor)
new Timeline(editor, () => rack.buses())
new Transport(editor)
new Library(editor, () => rack.buses())
new Sidebar(editor)

document.onkeydown = (e) => {
  if (
    e.isComposing ||
    modal().open ||
    (e.target as HTMLElement).closest('input,textarea,select,#shell,dialog')
  )
    return
  if (piano.key(e)) {
    e.preventDefault()
    return
  }
  const key = e.key.toLowerCase()
  const command = e.ctrlKey || e.metaKey
  if (command && key === 'k') {
    e.preventDefault()
    button('assistant').click()
    document.getElementById('prompt')?.focus()
    return
  }
  if (command && key === 'o') {
    e.preventDefault()
    void api.project('open').catch(report)
    return
  }
  if (command && e.shiftKey && key === 's') {
    e.preventDefault()
    void files.save(true).catch(report)
    return
  }
  if (key === '?') {
    e.preventDefault()
    files.shortcuts()
    return
  }
  const map: Record<string, string> = command
    ? { z: e.shiftKey ? 'redo' : 'undo', y: 'redo', s: 'save', d: 'duplicate', j: 'panel' }
    : {
        ' ': 'play',
        n: 'notesTab',
        e: 'effectsTab',
        r: 'record',
        k: 'metronome',
        l: e.shiftKey ? 'cycle' : 'loop',
        home: 'home',
        delete: 'delete',
        backspace: 'delete',
      }
  const name = map[key]
  if (name) {
    e.preventDefault()
    if (!e.repeat) button(name).click()
  }
}
const keys = editor.project.tracks.find((t) => t.kind === 'keys')?.clips[0]
if (keys && editor.project.name === 'Midnight Drive' && !editor.state.dirty && !editor.state.location)
  editor.focus({ clip: keys.id, panel: 'notes' })
else editor.render()
