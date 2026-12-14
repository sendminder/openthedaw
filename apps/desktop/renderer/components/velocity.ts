import { pitchName } from '../../../../packages/model/composer'
import type { Note, Pattern } from '../../../../packages/model/project'
import type { Editor } from '../editor'
import { $, button, clamp, click, icon, input, open, close } from '../ui'

export const velocityMarkup = () => `<div class="velocities">
    <div id="velGrip" role="separator" aria-label="Resize velocity lane" title="Drag to resize velocity lane"></div>
    <div class="velocity-key"><span>127</span><strong>VEL</strong><span>1</span></div>
    <div id="velocityScroll"><div id="velocityBars"></div></div>
  </div>
  <div class="note-footer line">
    <label for="noteVelocity">Velocity</label>
    <button id="velocityDown" title="Decrease velocity · [">${icon('Minus', 12)}</button>
    <input id="noteVelocity" type="number" aria-label="Velocity" placeholder="—" min="1" max="127" step="1">
    <button id="velocityUp" title="Increase velocity · ]">${icon('Plus', 12)}</button>
    <input type="range" id="velocityRange" aria-label="Set velocity" min="1" max="127" step="1">
    <button id="velocityRamp" title="Set a velocity ramp across selected notes or the whole clip">${icon('ArrowUpRight', 13)}Ramp</button>
    <span class="note-tip" id="velocityTip"></span>
  </div>`

const level = (n: number) => clamp(Math.round(n), 1, 127)
const height = (v: number) => `calc(4px + (100% - 9px) * ${(v - 1) / 126})`
const label = (n: Note, v: number) => pitchName(n.pitch) + ' · Velocity ' + v

/** Offset only the velocity stems of simultaneous notes. Timing stays on the piano grid. */
export function velocityPositions(notes: Note[], lengthTicks: number, width: number) {
  const positions = new Map<string, number>()
  const ordered = [...notes].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
  const at = (i: number) => (width * ordered[i].tick) / lengthTicks
  for (let i = 0; i < ordered.length;) {
    const start = at(i)
    let end = i + 1
    while (end < ordered.length && at(end) - start < 7) end++
    const limit = end < ordered.length ? at(end) : width
    const step = clamp((limit - start) / (end - i), 1, 10)
    for (let j = i; j < end; j++) positions.set(ordered[j].id, Math.min(width - 7, start + (j - i) * step))
    i = end
  }
  return positions
}

export class VelocityLane {
  private pattern?: Pattern
  private selected: Note[] = []
  private bars = new Map<string, HTMLElement>()
  private keys = new Map<string, HTMLElement>()
  private lastHeight?: number
  private defaultVelocity = 96
  constructor(
    private editor: Editor,
    private choose: (id: string, add: boolean) => void,
    private hear: (pitch: number, velocity: number) => void,
  ) {}
  get defaultValue() {
    return this.defaultVelocity
  }
  mount(c: Pattern) {
    this.pattern = c
    this.bars.clear()
    this.keys.clear()
    const row = $('velocityBars')
    row.innerHTML = c.notes
      .map(
        (n) =>
          `<div data-vel="${n.id}" title="${label(n, n.velocity)}" style="height:${height(n.velocity)}"><i></i></div>`,
      )
      .join('')
    row.querySelectorAll<HTMLElement>('[data-vel]').forEach((el) => this.bars.set(el.dataset.vel!, el))
    $('noteSheet')
      .querySelectorAll<HTMLElement>('[data-note]')
      .forEach((el) => this.keys.set(el.dataset.note!, el))
    row.onpointerdown = (e) => this.down(e)
    const number = input('noteVelocity'),
      range = input('velocityRange')
    number.onchange = () => {
      if (!Number.isFinite(number.valueAsNumber)) {
        this.select(this.selected)
        return
      }
      this.commit({ value: level(number.valueAsNumber) })
    }
    number.onkeydown = (e) => {
      if (e.key === 'Escape') this.select(this.selected)
      if (e.key === 'Escape' || e.key === 'Enter') number.blur()
    }
    range.oninput = () => this.preview({ value: range.valueAsNumber })
    range.onchange = () => this.commit({ value: range.valueAsNumber })
    range.onpointercancel = () => this.preview({ delta: 0 })
    click('velocityDown', (e) => this.nudge(e.shiftKey ? -10 : -1))
    click('velocityUp', (e) => this.nudge(e.shiftKey ? 10 : 1))
    click('velocityRamp', () => this.ramp())
    const grip = $('velGrip')
    if (this.lastHeight) $('piano').style.setProperty('--vel', this.lastHeight + 'px')
    grip.onpointerdown = (e) => {
      if (e.button !== 0) return
      const start = grip.parentElement!.offsetHeight
      grip.setPointerCapture(e.pointerId)
      grip.onpointermove = (move) => {
        this.lastHeight = clamp(
          start + e.clientY - move.clientY,
          44,
          Math.floor($('piano').clientHeight * 0.48),
        )
        $('piano').style.setProperty('--vel', this.lastHeight + 'px')
      }
      grip.onpointerup = grip.onpointercancel = () => {
        grip.onpointermove = null
      }
    }
  }
  layout(width: number) {
    const c = this.pattern
    if (!c) return
    $('velocityBars').style.width = width + 'px'
    for (const [id, left] of velocityPositions(c.notes, c.lengthTicks, width))
      this.bars.get(id)!.style.left = left + 'px'
  }
  select(notes: Note[]) {
    this.selected = notes
    const disabled = !notes.length || this.editor.locked
    for (const id of ['velocityUp', 'velocityDown']) button(id).disabled = disabled
    button('velocityRamp').disabled =
      this.editor.locked || (notes.length || this.pattern?.notes.length || 0) < 2
    input('noteVelocity').disabled = input('velocityRange').disabled = disabled
    const v = notes[0]?.velocity
    const mixed = notes.some((n) => n.velocity !== v)
    input('noteVelocity').value = notes.length && !mixed ? String(v) : ''
    input('noteVelocity').placeholder = mixed ? 'Mix' : '—'
    this.slider(v || this.defaultVelocity)
    $('velocityTip').textContent =
      notes.length > 1
        ? 'Drag a bar to keep dynamics · Enter a value to match all'
        : notes.length
          ? 'Drag a bar · [ / ] to adjust · Shift for steps of 10'
          : 'Select a note or drag a velocity bar'
    for (const [id, bar] of this.bars)
      bar.classList.toggle('chosen', this.keys.get(id)?.classList.contains('chosen') || false)
  }
  private ramp() {
    if (!this.pattern || this.editor.locked) return
    const pattern = this.pattern
    const notes = this.selected.length ? this.selected : pattern.notes
    const ids = notes.length === pattern.notes.length ? undefined : notes.map((n) => n.id)
    open(
      'Velocity ramp',
      `<p>Set the first and last velocities for ${ids ? notes.length + ' selected notes' : 'all notes in this clip'}. Notes at the same time get the same velocity.</p>
      <div class="pair"><label>Start<input type="number" id="rampFrom" min="1" max="127" value="50"></label>
      <label>End<input type="number" id="rampTo" min="1" max="127" value="110"></label></div>
      <div class="line"><button id="reverseRamp">${icon('RefreshCw', 14)}Reverse</button><div class="spacer"></div><button id="applyRamp" class="primary">Apply ramp</button></div>`,
    )
    const start = input('rampFrom'),
      end = input('rampTo')
    click('reverseRamp', () => {
      ;[start.value, end.value] = [end.value, start.value]
    })
    click('applyRamp', async () => {
      if (
        await this.editor.edit({
          op: 'velocityRamp',
          clip: pattern.id,
          notes: ids,
          from: start.valueAsNumber,
          to: end.valueAsNumber,
        })
      )
        close()
    })
  }
  nudge(delta: number) {
    this.commit({ delta })
  }
  private slider(value: number) {
    const range = input('velocityRange')
    range.value = String(value)
    range.style.setProperty('--v', ((value - 1) * 100) / 126 + '%')
  }
  private preview(change: { value?: number; delta?: number }, anchor = this.selected[0]) {
    if (!anchor) return
    const next = (n: Note) => change.value ?? level(n.velocity + (change.delta || 0))
    for (const n of this.selected) {
      const v = next(n),
        bar = this.bars.get(n.id)!
      bar.style.height = height(v)
      bar.title = label(n, v)
      this.keys.get(n.id)!.style.setProperty('--intensity', 35 + v * 0.48 + '%')
    }
    input('noteVelocity').value = String(next(anchor))
    this.slider(next(anchor))
    $('velocityTip').textContent =
      label(anchor, next(anchor)) +
      (this.selected.length > 1 ? ' · ' + this.selected.length + ' selected' : '')
  }
  private commit(change: { value?: number; delta?: number }, anchor = this.selected[0]) {
    if (!this.pattern || !anchor || this.editor.locked) return
    const next = (n: Note) => change.value ?? level(n.velocity + (change.delta || 0))
    if (this.selected.every((n) => n.velocity === next(n))) {
      this.select(this.selected)
      return
    }
    this.defaultVelocity = next(anchor)
    this.hear(anchor.pitch, next(anchor))
    const ids =
      this.selected.length === this.pattern.notes.length ? undefined : this.selected.map((n) => n.id)
    void this.editor.edit({ op: 'velocity', clip: this.pattern.id, notes: ids, ...change })
  }
  private down(e: PointerEvent) {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-vel]')
    if (!el || e.button !== 0 || this.editor.locked) return
    e.preventDefault()
    $('keysScroll').focus({ preventScroll: true })
    const id = el.dataset.vel!
    this.choose(id, e.shiftKey)
    const note = this.selected.find((n) => n.id === id)
    if (!note) return
    const h = $('velocityBars').clientHeight - 9
    let delta = 0
    el.setPointerCapture(e.pointerId)
    const reset = () => {
      el.onpointermove = null
      el.onpointerup = null
      el.onpointercancel = null
    }
    el.onpointermove = (move) => {
      const shift = Math.round((((e.clientY - move.clientY) * 126) / h) * (move.altKey ? 0.2 : 1))
      delta = clamp(shift, 1 - note.velocity, 127 - note.velocity)
      this.preview({ delta }, note)
    }
    el.onpointerup = () => {
      reset()
      if (delta) this.commit({ delta }, note)
      else {
        this.select(this.selected)
        this.hear(note.pitch, note.velocity)
      }
    }
    el.onpointercancel = () => {
      reset()
      this.preview({ delta: 0 })
      this.select(this.selected)
    }
  }
}
