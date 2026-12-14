import {
  BAR,
  channelNames,
  instruments,
  moods,
  tonics,
  type Feel,
  type Instrument,
  type Mood,
} from '../../../../packages/model/project'
import type { CatalogEntry } from '../../../../packages/protocol'
import type { Editor } from '../editor'
import { $, bind, button, choice, click, close, escape, icon, input, open, select, toast } from '../ui'

export class Library {
  private catalog: CatalogEntry[] = []
  private address = ''
  constructor(
    private editor: Editor,
    private buses: () => void,
  ) {
    click('stems', () => this.stems())
    click('add', () => this.add())
  }
  private add() {
    open(
      'Add to project',
      [
        choice('compose', 'WandSparkles', 'Generate a pattern'),
        choice('emptyPattern', 'Piano', 'Draw notes in a blank clip'),
        choice('addAudio', 'FileAudio2', 'Import audio or MIDI'),
        choice('cloud', 'CloudDownload', 'Browse cloud stems'),
        choice('emptyTrack', 'AudioLines', 'Empty audio track'),
        choice('newBus', 'Workflow', 'Create or select a bus'),
      ].join(''),
    )
    bind({
      compose: () => this.pattern(false),
      emptyPattern: () => this.pattern(true),
      addAudio: () => button('import').click(),
      cloud: () => this.stems(),
      emptyTrack: () =>
        this.editor.edit({
          op: 'track',
          kind: 'audio',
          name: 'Audio ' + (this.editor.project.tracks.length + 1),
        }),
      newBus: this.buses,
    })
  }
  private pattern(empty: boolean) {
    const { track, project } = this.editor
    const index = instruments.findIndex((k) => k === track.kind)
    const selected = empty ? 'keys' : instruments[index] || 'keys'
    open(
      empty ? 'New note clip' : 'Pattern composer',
      `
      <div class="pair">
        <label>Instrument<select id="instrument">${instruments.map((k) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${k === 'pad' ? 'Pad' : channelNames[k]}</option>`).join('')}</select></label>
        <label>${empty ? 'Clip name' : 'Mood'}${
          empty
            ? '<input id="patternName" placeholder="Untitled" maxlength="128">'
            : `<select id="mood">${moods.map((m) => `<option value="${m}">${m[0].toUpperCase() + m.slice(1)}</option>`).join('')}</select>`
        }</label>
      </div>
      <div class="pair"><label>Start bar<input id="startBar" type="number" min="1" max="4096" value="${Math.floor(this.editor.tick / BAR) + 1}"></label>
        <label>Length in bars<input id="lengthBars" type="number" min="1" max="32" value="4"></label></div>
      <label>Destination<select id="destination"><option value="">New track</option>
        ${project.tracks.map((t) => `<option value="${t.id}">${escape(t.name)}</option>`).join('')}</select></label>
      ${
        empty
          ? ''
          : `<div class="pair" id="keyChoice">
        <label>Key<select id="tonic">${tonics.map((k) => `<option value="${k}" ${k === 'A' ? 'selected' : ''}>${k.replace('#', '♯')}</option>`).join('')}</select></label>
        <label>Scale<select id="scale"><option value="minor">Minor</option><option value="major">Major</option></select></label>
      </div>
      <div class="pair">
        <label>Swing (50–75%)<input type="number" id="swing" min="50" max="75" value="50"></label>
        <label>Variation<input id="seed" type="number" min="0" max="1000000" value="${project.tracks.length}"></label>
      </div>`
      }
      <button class="primary" id="createPattern">${empty ? 'Create and open piano roll' : 'Preview pattern'}</button>`,
    )
    if (!empty) {
      const update = () => {
        $('keyChoice').hidden = select('instrument').value === 'drums'
      }
      select('instrument').onchange = update
      update()
    }
    click('createPattern', async () => {
      const kind = select('instrument').value as Instrument
      const mood = empty ? 'warm' : (select('mood').value as Mood)
      const bars = input('lengthBars').valueAsNumber,
        bar = input('startBar').valueAsNumber
      const feel: Feel | undefined = empty
        ? undefined
        : {
            tonic: select('tonic').value as Feel['tonic'],
            scale: select('scale').value as Feel['scale'],
            swing: input('swing').valueAsNumber,
          }
      const action = {
        op: 'generate' as const,
        kind,
        empty,
        bar,
        bars,
        mood,
        feel,
        track: select('destination').value || undefined,
        seed: empty ? 0 : input('seed').valueAsNumber,
        name: empty ? input('patternName').value.trim() || channelNames[kind] : undefined,
      }
      if (empty) {
        if (!(await this.editor.edit(action))) return
      } else
        await this.editor.api.propose(
          this.editor.request([action]),
          `${mood} ${kind} · ${bars} bars at bar ${bar}`,
        )
      close()
      this.editor.focus({ panel: 'notes' })
    })
  }
  private stems() {
    open(
      'Stem library',
      `
      <p>Open a catalog or an audio file from a trusted HTTPS source. Downloads are copied into your project when you save.</p>
      <div class="line search"><input id="catalogUrl" type="url" placeholder="https://…/catalog.json" value="${escape(this.address)}" autocomplete="off" spellcheck="false">
      <button id="loadCatalog" class="outline">Open</button></div>
      <div id="stemList"></div>`,
    )
    const render = () => {
      $('stemList').innerHTML = !this.catalog.length
        ? '<p>WAV, AIFF, MP3, FLAC and Ogg are supported.</p>'
        : `<label>Place at bar<input id="stemBar" type="number" min="1" max="4096" value="${Math.floor(this.editor.tick / BAR) + 1}"></label>
          <input type="search" id="stemQuery" placeholder="Filter by name, mood or BPM">
          <div class="results">${this.catalog
            .map(
              (entry, i) => `<button id="stem${i}" class="feature choice">
            <strong>${icon('CloudDownload', 14)} ${escape(entry.name)}</strong>
            <small>${escape([entry.bpm && entry.bpm + ' BPM', entry.key, entry.mood, entry.credit, entry.license].filter(Boolean).join(' · '))}</small>
          </button>`,
            )
            .join('')}</div>`
      if (!this.catalog.length) return
      input('stemQuery').oninput = () => {
        const q = input('stemQuery').value.trim().toLowerCase()
        this.catalog.forEach(
          (entry, i) => ($('stem' + i).hidden = !JSON.stringify(entry).toLowerCase().includes(q)),
        )
      }
      this.catalog.forEach((entry, i) =>
        click('stem' + i, async () => {
          const list = $('stemList')
          const item = button('stem' + i)
          item.disabled = true
          try {
            await this.editor.api.download(entry.id, (input('stemBar').valueAsNumber - 1) * BAR)
            if (list.isConnected) close()
            toast('Added ' + entry.name)
          } finally {
            item.disabled = false
          }
        }),
      )
    }
    render()
    click('loadCatalog', async () => {
      const url = input('catalogUrl').value.trim()
      const load = button('loadCatalog')
      load.disabled = true
      load.textContent = 'Opening…'
      try {
        this.catalog = await this.editor.api.catalog(url)
        this.address = url
        if (load.isConnected) {
          $('modalError')?.remove()
          render()
        }
      } finally {
        load.disabled = false
        load.textContent = 'Open'
      }
    })
    input('catalogUrl').onkeydown = (e) => {
      if (e.key === 'Enter') button('loadCatalog').click()
    }
  }
}
