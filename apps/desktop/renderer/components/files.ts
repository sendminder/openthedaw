import type { Editor } from '../editor'
import { $, bind, button, choice, click, close, escape, input, open, report, select, toast } from '../ui'

/** Paths and native dialogs stay in Main. Dropped File objects cross a limited preload bridge. */
export class ProjectFiles {
  constructor(private editor: Editor) {
    click('project', () => this.menu())
    click('save', () => this.save(false))
    click('import', () => editor.api.importFiles(editor.tick))
    click('export', () => this.exportDialog())
    document.addEventListener('dragover', (e) => {
      e.preventDefault()
      if (e.dataTransfer?.types.includes('Files') && !editor.locked) $('editor').classList.add('drop')
    })
    document.addEventListener('dragleave', (e) => {
      if (!e.relatedTarget) $('editor').classList.remove('drop')
    })
    document.addEventListener('drop', (e) => {
      e.preventDefault()
      $('editor').classList.remove('drop')
      const files = Array.from(e.dataTransfer?.files || [])
      if (files.length && !editor.locked) void editor.api.importFiles(editor.tick, files).catch(report)
    })
    editor.onRender(() => {
      $('title').textContent = editor.project.name + (editor.state.dirty ? ' •' : '')
      button('project').title = editor.state.location || 'Project menu'
      document.title = editor.project.name + ' — OpenTheDAW'
    })
  }
  async save(copy: boolean) {
    if (await this.editor.api.project(copy ? 'saveAs' : 'save')) toast('Project saved')
  }
  private menu() {
    open(
      'Project',
      `<div class="line search"><input id="rename" aria-label="Project name" maxlength="128" value="${escape(this.editor.project.name)}"><button class="outline" id="setName">Rename</button></div>` +
        [
          choice('new', 'FilePlus2', 'New project'),
          choice('open', 'FolderOpen', 'Open project…'),
          choice('saveAs', 'SaveAll', 'Save as…'),
          choice('loadDemo', 'Disc3', 'Open Midnight Drive demo'),
          choice('hotkeys', 'Keyboard', 'Keyboard shortcuts'),
        ].join(''),
    )
    click('setName', async () => {
      if (await this.editor.edit({ op: 'rename', name: input('rename').value })) close()
    })
    input('rename').onkeydown = (e) => {
      if (e.key === 'Enter') button('setName').click()
    }
    bind({
      new: () => this.editor.api.project('new'),
      open: () => this.editor.api.project('open'),
      saveAs: () => this.save(true),
      loadDemo: () => this.editor.api.project('demo'),
      hotkeys: () => this.shortcuts(),
    })
  }
  shortcuts() {
    const mod = navigator.userAgent.includes('Macintosh') ? '⌘' : 'Ctrl + '
    const shortcuts = [
      ['Play or pause', 'Space'],
      ['Return to start', 'Home'],
      ['Record or stop recording', 'R'],
      ['Loop project', 'L'],
      ['Loop selected clip', 'Shift + L'],
      ['Metronome', 'K'],
      ['Show notes', 'N'],
      ['Show effects', 'E'],
      ['Toggle sidebar', mod + 'J'],
      ['Focus Assistant', mod + 'K'],
      ['Select a track range', 'Shift + click'],
      ['Toggle a track', mod + 'click'],
      ['Save', mod + 'S'],
      ['Open project', mod + 'O'],
      ['Undo / redo', mod + 'Z / Shift + ' + mod + 'Z'],
      ['Duplicate clip', mod + 'D'],
      ['Delete selection', 'Backspace'],
      ['Adjust velocity', '[ / ]'],
      ['Velocity by ten', 'Shift + [ / ]'],
      ['Move notes', 'Arrow keys'],
      ['Change note length', 'Shift + ← / →'],
      ['Transpose one octave', 'Shift + ↑ / ↓'],
      ['Copy / paste notes at ruler', mod + 'C / ' + mod + 'V'],
      ['Add to selection', 'Shift + click'],
      ['Ignore note snap', 'Alt + drag'],
    ]
    open(
      'Keyboard shortcuts',
      shortcuts
        .map(([name, key]) => `<div class="line">${name}<div class="spacer"></div><kbd>${key}</kbd></div>`)
        .join(''),
    )
  }
  private exportDialog() {
    const p = this.editor.project
    open(
      'Export',
      `
      <label>Format<select id="format"><option value="wav">WAV · 48 kHz · 24-bit stereo</option><option value="midi">MIDI · 960 PPQ</option><option value="stems">Stem pack · WAVs + catalog</option></select></label>
      <label id="sourceField">Source<select id="source"></select></label>
      <div id="packInfo" class="pair" hidden>
        <label>Credit<input id="credit" maxlength="128" placeholder="Artist or project"></label>
        <label>Usage terms<input id="license" maxlength="128" placeholder="Contact creator"></label>
      </div>
      <label id="tailField">Extra time for reverb and delay (seconds)<input id="tail" type="number" min="0" max="10" step=".1" value="0"></label>
      <p id="exportHint"></p><button id="writeFile" class="primary">Export…</button>`,
    )
    const hints = () => {
      const midi = select('format').value === 'midi'
      const pack = select('format').value === 'stems'
      $('tailField').hidden = midi
      $('sourceField').hidden = pack
      $('packInfo').hidden = !pack
      $('exportHint').textContent = pack
        ? 'Save one aligned WAV per track and a catalog.json for your own HTTPS library. Files stay on this computer.'
        : midi
          ? 'Includes note clips and project tempo. Audio clips and effects are omitted.'
          : select('source').value
            ? 'The stem includes track effects, pan and gain. Bus and master processing, mute and solo are skipped.'
            : 'The mix includes all active tracks, buses and master effects.'
    }
    const choose = () => {
      const midi = select('format').value === 'midi'
      const tracks = p.tracks.filter((t) => !midi || t.clips.some((c) => c.type === 'pattern'))
      select('source').innerHTML =
        `<option value="">${midi ? 'All note tracks' : 'Full mix'}</option>` +
        tracks.map((t) => `<option value="${t.id}">${escape(t.name)}</option>`).join('')
      button('writeFile').disabled = !tracks.length
      hints()
      if (!tracks.length) $('exportHint').textContent = 'There are no tracks to export in this format.'
    }
    select('format').onchange = choose
    select('source').onchange = hints
    choose()
    click('writeFile', async () => {
      const submit = button('writeFile'),
        format = select('format').value as 'wav' | 'midi' | 'stems'
      const track = select('source').value || undefined
      submit.disabled = true
      submit.textContent = 'Exporting…'
      try {
        if (
          await this.editor.api.export({
            format,
            track,
            tail: format !== 'midi' ? input('tail').valueAsNumber : undefined,
            credit: input('credit').value.trim() || undefined,
            license: input('license').value.trim() || undefined,
          })
        ) {
          if (submit.isConnected) close()
          toast(format.toUpperCase() + ' exported')
        }
      } finally {
        submit.disabled = false
        submit.textContent = 'Export…'
      }
    })
  }
}
