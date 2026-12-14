import { BAR, PPQ, type Note, type Pattern } from '../../../../packages/model/project'
import { pitchName } from '../../../../packages/model/composer'
import type { Editor } from '../editor'
import { VelocityLane, velocityMarkup } from './velocity'
import { $, active, button, clamp, click, escape, icon, palette, report, select } from '../ui'

const keyWidth = 50
const drumNames: Record<number, string> = { 36: 'Kick', 38: 'Snare', 42: 'Hat', 46: 'Open' }
const position = (pitch: number) => `calc(var(--row) * ${127 - pitch})`
const percent = (tick: number, c: Pattern) => (100 * tick) / c.lengthTicks + '%'

export class PianoRoll {
  private lastId?: string
  private resolution = 240
  private width = 0
  private rowHeight = 16
  private lastFrame = -1
  private zoom = 1
  private selected = new Set<string>()
  private clipboard: Note[] = []
  private cursor = 0
  private audition = true
  private lane: VelocityLane
  private canvas = $('piano')
  constructor(private editor: Editor) {
    editor.selectedNotes = () => (this.canvas.hidden ? [] : this.notes.map((n) => n.id))
    this.lane = new VelocityLane(
      editor,
      (id, add) => this.choose(id, add),
      (pitch, v) => this.sound(pitch, v),
    )
    const grip = $('splitter')
    grip.ondblclick = () => this.canvas.style.removeProperty('--panel-height')
    grip.onpointerdown = (e) => {
      if (e.button !== 0) return
      grip.setPointerCapture(e.pointerId)
      const h = this.canvas.clientHeight
      grip.onpointermove = (move) => {
        this.canvas.style.setProperty(
          '--panel-height',
          clamp(h + e.clientY - move.clientY, 220, innerHeight - 332) + 'px',
        )
      }
      grip.onpointerup = grip.onpointercancel = () => {
        grip.onpointermove = null
      }
    }
    editor.onRender(() => this.draw())
    editor.onMeter(() => this.indicator())
    new ResizeObserver(() => {
      if (!this.canvas.hidden) this.layout()
    }).observe(this.canvas)
  }
  private get clip() {
    const c = this.editor.clip
    return c?.type === 'pattern' ? c : undefined
  }
  private get notes() {
    return this.clip?.notes.filter((n) => this.selected.has(n.id)) ?? []
  }

  private choose(key: string, add: boolean) {
    if (!add && !this.selected.has(key)) this.selected.clear()
    if (add && this.selected.has(key)) this.selected.delete(key)
    else this.selected.add(key)
    this.editor.noteId = undefined
    this.highlight()
  }
  private sound(pitch: number, velocity: number) {
    const c = this.clip
    if (this.audition && c && !this.editor.meter.playing && !this.editor.meter.recording)
      void this.editor.api.audition(c.instrument, c.mood, pitch, velocity, c.toneAmount).catch(report)
  }
  private draw() {
    const c = this.clip
    const visible = !!c && this.editor.panel === 'notes' && !this.editor.collapsed
    this.canvas.hidden = $('splitter').hidden = !visible
    if (!visible || !c) return
    const x = $('keysScroll')?.scrollLeft ?? 0
    const y = $('keysScroll')?.scrollTop ?? 0
    const changed = c.id !== this.lastId
    if (changed) {
      this.selected.clear()
      this.cursor = 0
      this.zoom = 1
    }
    this.lastId = c.id
    if (this.editor.noteId && c.notes.some((n) => n.id === this.editor.noteId))
      this.selected = new Set([this.editor.noteId])
    this.selected = new Set(this.notes.map((n) => n.id))
    const tracks = this.editor.track.clips.filter((other) => other.type === 'pattern')
    this.canvas.style.setProperty('--c', palette[this.editor.track.kind][0])
    this.canvas.innerHTML = `<div class="piano-tools line">
      <select id="patternChoice" aria-label="Note clip">${tracks.map((clip) => `<option value="${clip.id}" ${clip.id === c.id ? 'selected' : ''}>${Math.floor(clip.tick / BAR) + 1} · ${escape(clip.label)}</option>`).join('')}</select>
      <button id="playClip" title="Play from clip start">${icon('Play', 13)}</button>
      <button id="listenNote" title="Audition notes while stopped">${icon('Headphones', 14)}</button>
      <span class="divider"></span>
      <button id="lowerNote" title="Down a semitone">${icon('ArrowDown', 14)}</button>
      <button id="raiseNote" title="Up a semitone">${icon('ArrowUp', 14)}</button>
      <button id="removeNote" title="Delete notes">${icon('Trash2', 14)}</button>
      <span id="noteInfo"></span>
      <div class="spacer"></div>
      <button id="quantize" title="Snap selected notes or the entire pattern to the grid">${icon('Grid2x2', 13)}Quantize</button>
      <select id="noteGrid" aria-label="Note grid">${[4, 8, 16, 32].map((d) => `<option value="${BAR / d}" ${BAR / d === this.resolution ? 'selected' : ''}>1/${d}</option>`).join('')}</select>
      <button id="notesOut" title="Zoom out">${icon('ZoomOut', 14)}</button>
      <button id="notesIn" title="Zoom in">${icon('ZoomIn', 14)}</button>
    </div>
    <div id="keysScroll" tabindex="0" aria-label="Piano roll. Click an empty cell to add a note or drag a note to edit it">
      <div id="keyspace">
        <div class="piano-header"><div class="piano-corner">${icon('Pencil', 12)}</div><div id="noteRuler"></div></div>
        <div id="keyRows"></div>
        <div id="noteSheet">
          <div id="noteHead"></div>
          ${c.notes
            .map(
              (
                n,
              ) => `<div tabindex="0" role="button" aria-label="${pitchName(n.pitch)} · ${n.velocity}" class="midi" data-note="${n.id}"
             style="top:${position(n.pitch)};left:${percent(n.tick, c)};width:${percent(n.lengthTicks, c)};--intensity:${35 + n.velocity * 0.48}%">
            <span>${pitchName(n.pitch)}</span><i class="resize"></i></div>`,
            )
            .join('')}
        </div>
      </div>
    </div>
    ${velocityMarkup()}`
    $('keyRows').innerHTML = Array.from({ length: 128 }, (_, i) => {
      const pitch = 127 - i,
        isBlack = [1, 3, 6, 8, 10].includes(pitch % 12)
      return `<div class="key-row ${isBlack ? 'black' : ''} ${pitch % 12 === 0 ? 'octave' : ''}"><b data-key="${pitch}" title="Play ${pitchName(pitch)}">${(c.instrument === 'drums' && drumNames[pitch]) || pitchName(pitch)}</b></div>`
    }).join('')
    select('patternChoice').onchange = (e) =>
      this.editor.focus({ clip: (e.target as HTMLSelectElement).value, panel: 'notes' })
    select('noteGrid').onchange = () => {
      this.resolution = +select('noteGrid').value
      this.layout()
    }
    $('noteSheet').onpointerdown = (e) => this.pointer(e, c)
    this.lane.mount(c)
    active('listenNote', this.audition)
    click('listenNote', () => active('listenNote', (this.audition = !this.audition)))
    $('keyRows').onpointerdown = (e) => {
      const key = (e.target as HTMLElement).closest<HTMLElement>('[data-key]')
      if (!key) return
      this.sound(Number(key.dataset.key), this.lane.defaultValue)
      key.classList.add('sounding')
      setTimeout(() => key.classList.remove('sounding'), 200)
    }
    $('noteSheet').oncontextmenu = (e) => e.preventDefault()
    $('noteRuler').onpointerdown = (e) => {
      this.cursor = clamp(this.time(e), 0, c.lengthTicks - 1)
      void this.editor.seek(c.tick + this.cursor).catch(report)
    }
    $('keysScroll').onscroll = () => {
      $('velocityScroll').scrollLeft = $('keysScroll').scrollLeft
    }
    click('lowerNote', () => this.transpose(-1))
    click('raiseNote', () => this.transpose(1))
    click('removeNote', () => this.delete())
    click('quantize', () =>
      this.editor.edit({
        op: 'quantize',
        clip: c.id,
        grid: this.resolution,
        notes: this.selected.size ? [...this.selected] : undefined,
      }),
    )
    click('notesOut', () => {
      this.zoom = Math.max(0.5, this.zoom / 1.5)
      this.layout()
    })
    click('notesIn', () => {
      this.zoom = Math.min(6, this.zoom * 1.5)
      this.layout()
    })
    click('playClip', async () => {
      if (this.editor.meter.playing) await this.editor.api.transport('pause')
      else {
        await this.editor.seek(c.tick)
        await this.editor.api.transport('play')
      }
    })
    this.layout()
    const list = $('keysScroll')
    const pitches = c.notes.map((n) => n.pitch)
    const center = c.notes.length ? Math.round((Math.min(...pitches) + Math.max(...pitches)) / 2) : 60
    list.scrollTop = changed
      ? (127 - center) * this.rowHeight - list.clientHeight / 2 + 10 + this.rowHeight / 2
      : y
    list.scrollLeft = changed ? 0 : x
    this.highlight()
    this.indicator()
  }
  private layout() {
    const c = this.clip
    if (!c || !$('keyspace')) return
    const list = $('keysScroll')
    const pitches = c.notes.map((n) => n.pitch)
    const spread = pitches.length ? Math.max(...pitches) - Math.min(...pitches) + 2 : 12
    const rowHeight = clamp(Math.floor((list.clientHeight - 22) / spread), 12, 18)
    const center = (list.scrollTop + list.clientHeight / 2 - 20) / this.rowHeight
    this.canvas.style.setProperty('--row', rowHeight + 'px')
    if (this.rowHeight !== rowHeight) list.scrollTop = center * rowHeight - list.clientHeight / 2 + 20
    this.rowHeight = rowHeight
    this.width = Math.max(
      list.clientWidth - keyWidth,
      Math.min(200000, (c.lengthTicks / PPQ) * 66 * this.zoom),
    )
    $('keyspace').style.width = this.width + keyWidth + 'px'
    this.lane.layout(this.width)
    const beat = (this.width * PPQ) / c.lengthTicks
    this.canvas.style.setProperty('--step', (beat * this.resolution) / PPQ + 'px')
    this.canvas.style.setProperty('--beat', beat + 'px')
    const count = Math.ceil(c.lengthTicks / PPQ)
    $('noteRuler').innerHTML = Array.from(
      { length: count },
      (_, i) =>
        `<span style="left:${i * beat}px">${i % 4 === 0 ? Math.floor((i * PPQ + c.tick) / BAR) + 1 : '·'}</span>`,
    ).join('')
  }
  private indicator() {
    const c = this.clip,
      el = $('noteHead')
    if (!c || this.canvas.hidden || !el) return
    const at = this.editor.tick - c.tick
    el.hidden = at < 0 || at > c.lengthTicks
    el.style.left = percent(at, c)
    if (!el.hidden && this.editor.meter.playing && this.lastFrame !== this.editor.meter.frame) {
      const list = $('keysScroll')
      const position = (at * this.width) / c.lengthTicks
      if (position < list.scrollLeft || position > list.scrollLeft + list.clientWidth - keyWidth - 4)
        list.scrollLeft = Math.max(0, position - 36)
      this.lastFrame = this.editor.meter.frame
    }
    if (this.editor.meter.playing && $('playClip').dataset.playing !== '1') {
      $('playClip').dataset.playing = '1'
      $('playClip').innerHTML = icon('Pause', 13)
    } else if (!this.editor.meter.playing && $('playClip').dataset.playing === '1') {
      $('playClip').dataset.playing = '0'
      $('playClip').innerHTML = icon('Play', 13)
    }
  }
  private highlight() {
    this.editor.selectionChanged()
    for (const el of this.canvas.querySelectorAll<HTMLElement>('[data-note],[data-vel]')) {
      el.classList.toggle('chosen', this.selected.has(el.dataset.note || el.dataset.vel!))
    }
    const notes = this.notes
    $('noteInfo').textContent =
      notes.length === 1
        ? pitchName(notes[0].pitch) + ' · ' + notes[0].lengthTicks + ' ticks'
        : notes.length
          ? notes.length + ' selected'
          : (this.clip?.notes.length ?? 0) + ' notes'
    for (const id of ['lowerNote', 'raiseNote', 'removeNote']) button(id).disabled = !notes.length
    this.lane.select(notes)
  }
  private time(e: PointerEvent) {
    return (
      Math.floor(
        ((e.clientX - $('noteSheet').getBoundingClientRect().left) * this.clip!.lengthTicks) /
          this.width /
          this.resolution,
      ) * this.resolution
    )
  }
  private marquee(e: PointerEvent, c: Pattern, sheet: HTMLElement) {
    const rect = sheet.getBoundingClientRect()
    const startX = e.clientX - rect.left,
      startY = e.clientY - rect.top
    const original = this.selected
    const box = document.createElement('div')
    box.id = 'selectionBox'
    sheet.setPointerCapture(e.pointerId)
    const reset = () => {
      box.remove()
      sheet.onpointermove = null
      sheet.onpointerup = null
      sheet.onpointercancel = null
    }
    sheet.onpointermove = (move) => {
      const x = clamp(move.clientX - rect.left, 0, rect.width),
        y = clamp(move.clientY - rect.top, 0, rect.height)
      if (!box.isConnected) {
        if (Math.hypot(x - startX, y - startY) < 4) return
        sheet.append(box)
      }
      const left = Math.min(x, startX),
        top = Math.min(y, startY)
      const right = Math.max(x, startX),
        bottom = Math.max(y, startY)
      Object.assign(box.style, {
        top: top + 'px',
        left: left + 'px',
        width: right - left + 'px',
        height: bottom - top + 'px',
      })
      this.editor.noteId = undefined
      this.selected = new Set(e.shiftKey ? original : [])
      const first = (left * c.lengthTicks) / rect.width,
        last = (right * c.lengthTicks) / rect.width
      for (const n of c.notes) {
        const pos = (127 - n.pitch) * this.rowHeight
        if (n.tick <= last && n.tick + n.lengthTicks > first && pos <= bottom && pos + this.rowHeight > top)
          this.selected.add(n.id)
      }
      this.highlight()
    }
    sheet.onpointerup = () => {
      const drawn = box.isConnected
      reset()
      if (drawn || e.shiftKey) return
      const tick = clamp(this.time(e), 0, c.lengthTicks - 1)
      const pitch = clamp(127 - Math.floor(startY / this.rowHeight), 0, 127)
      const velocity = this.lane.defaultValue
      this.sound(pitch, velocity)
      void this.editor.edit({
        op: 'addNotes',
        clip: c.id,
        notes: [{ tick, lengthTicks: Math.min(this.resolution, c.lengthTicks - tick), pitch, velocity }],
      })
    }
    sheet.onpointercancel = () => {
      reset()
      this.selected = original
      this.highlight()
    }
  }
  private pointer(e: PointerEvent, c: Pattern) {
    if (this.editor.locked) return
    e.preventDefault()
    $('keysScroll').focus({ preventScroll: true })
    const el = e.target as HTMLElement,
      node = el.closest<HTMLElement>('[data-note]')
    const sheet = $('noteSheet')
    if (!node) {
      if (e.button === 0) this.marquee(e, c, sheet)
      return
    }
    const key = node.dataset.note!
    this.choose(key, e.shiftKey)
    if (e.button === 2) {
      this.delete()
      return
    }
    if (!this.selected.has(key) || e.button !== 0) return
    const notes = this.notes
    const held = notes.find((n) => n.id === key)!
    this.sound(held.pitch, held.velocity)
    const resizing = el.classList.contains('resize')
    const noteElements = new Map(
      Array.from(sheet.querySelectorAll<HTMLElement>('[data-note]'), (el) => [el.dataset.note!, el]),
    )
    const drag = notes.map((n) => ({ n, el: noteElements.get(n.id)! }))
    node.setPointerCapture(e.pointerId)
    let dx = 0,
      dy = 0
    node.onpointermove = (move) => {
      const unit = move.altKey ? 1 : this.resolution
      const shift = Math.round(((move.clientX - e.clientX) * c.lengthTicks) / this.width / unit) * unit
      dx = clamp(
        shift,
        Math.max(...notes.map((n) => (resizing ? 1 - n.lengthTicks : -n.tick))),
        Math.min(...notes.map((n) => c.lengthTicks - n.tick - n.lengthTicks)),
      )
      const lastPitch = dy
      dy = resizing
        ? 0
        : clamp(
            Math.round((e.clientY - move.clientY) / this.rowHeight),
            -Math.min(...notes.map((n) => n.pitch)),
            127 - Math.max(...notes.map((n) => n.pitch)),
          )
      if (dy !== lastPitch) this.sound(held.pitch + dy, held.velocity)
      for (const { n, el } of drag) {
        el.style.left = percent(n.tick + (resizing ? 0 : dx), c)
        el.style.top = position(n.pitch + dy)
        el.style.width = percent(n.lengthTicks + (resizing ? dx : 0), c)
        el.firstElementChild!.textContent = pitchName(n.pitch + dy)
      }
    }
    node.onpointerup = () => {
      node.onpointermove = null
      node.onpointerup = null
      if (dx || dy)
        void this.editor.edit({
          op: 'shiftNotes',
          clip: c.id,
          notes: [...this.selected],
          ...(resizing ? { length: dx } : { ticks: dx, semitones: dy }),
        })
    }
    node.onpointercancel = () => this.draw()
  }
  private transpose(semitones: number) {
    if (!this.clip || !this.selected.size) return
    void this.editor.edit({ op: 'transpose', clip: this.clip.id, semitones, notes: [...this.selected] })
  }
  private delete() {
    if (!this.clip || !this.selected.size) return
    void this.editor.edit({ op: 'deleteNotes', clip: this.clip.id, notes: [...this.selected] })
  }
  key(e: KeyboardEvent) {
    const c = this.clip
    if (!c || this.canvas.hidden) return false
    const k = e.key.toLowerCase(),
      cmd = e.ctrlKey || e.metaKey
    if (k === 'escape') {
      this.editor.noteId = undefined
      this.selected.clear()
      this.highlight()
      return true
    }
    if (k === 'a' && cmd) {
      this.editor.noteId = undefined
      this.selected = new Set(c.notes.map((n) => n.id))
      this.highlight()
      return true
    }
    if (k === 'v' && cmd && this.clipboard.length) {
      const start = Math.min(...this.clipboard.map((n) => n.tick))
      void this.editor.edit({
        op: 'addNotes',
        clip: c.id,
        notes: this.clipboard.map((n) => ({
          tick: n.tick - start + this.cursor,
          pitch: n.pitch,
          lengthTicks: n.lengthTicks,
          velocity: n.velocity,
        })),
      })
      return true
    }
    if (!this.selected.size)
      return (k === 'backspace' || k === 'delete') && !!(e.target as HTMLElement).closest('#piano')
    if (e.code === 'BracketLeft' || e.code === 'BracketRight')
      this.lane.nudge((e.code === 'BracketLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1))
    else if (k === 'c' && cmd) this.clipboard = structuredClone(this.notes)
    else if (k === 'd' && cmd) {
      const chosen = this.notes
      const width =
        Math.max(...chosen.map((n) => n.tick + n.lengthTicks)) - Math.min(...chosen.map((n) => n.tick))
      void this.editor.edit({
        op: 'addNotes',
        clip: c.id,
        notes: chosen.map(({ pitch, tick, lengthTicks, velocity }) => ({
          pitch,
          tick: tick + width,
          lengthTicks,
          velocity,
        })),
      })
    } else if (k === 'backspace' || k === 'delete') this.delete()
    else if (k === 'arrowup' || k === 'arrowdown')
      this.transpose((k === 'arrowup' ? 1 : -1) * (e.shiftKey ? 12 : 1))
    else if (k === 'arrowleft' || k === 'arrowright') {
      const delta = (k === 'arrowleft' ? -1 : 1) * this.resolution
      void this.editor.edit({
        op: 'shiftNotes',
        clip: c.id,
        notes: [...this.selected],
        ...(e.shiftKey ? { length: delta } : { ticks: delta }),
      })
    } else return false
    return true
  }
}
