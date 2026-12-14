import { layoutClips } from './clip-layout'
import { BAR, clipTicks, duration, tickAt, type Channel, type Clip } from '../../../../packages/model/project'
import type { Meter } from '../../../../packages/protocol'
import type { Editor } from '../editor'
import {
  $,
  active,
  button,
  canvasSize,
  clamp,
  click,
  escape,
  format,
  icon,
  input,
  palette,
  report,
} from '../ui'

const fader = (t: Channel) => `<div class="readout">
  <input aria-label="${escape(t.name)} volume" data-volume="${t.id}" type="range" min="-60" max="6" step="0.5" value="${t.db}" style="--v:${((t.db + 60) / 66) * 100}%">
  <span>${format(t.db)} dB</span></div>`
const flag = (on: boolean, name: string, letter: string) =>
  `<button class="ms ${on ? (letter === 'M' ? 'muted' : 'active') : ''}" data-flag="${name}" title="${name}" aria-pressed="${on}">${letter}</button>`
function strip(t: Channel, on: boolean, primary: boolean, index: number) {
  const [color, glyph] = palette[t.kind]
  return `<div class="strip ${on ? 'selected' : ''} ${primary ? 'primary-track' : ''}" data-id="${t.id}" title="Track ${index + 1} · Shift-click for a range, Cmd/Ctrl-click to toggle" style="--c:${color}">
    <div class="badge">${icon(glyph, 18)}</div>
    <div class="info">
      <div class="row"><strong title="${escape(t.name)}">${escape(t.name)}</strong>
        ${flag(t.mute, 'mute', 'M')}${flag(t.solo, 'solo', 'S')}</div>
      ${fader(t)}
    </div>
  </div>`
}

export class Timeline {
  private total = 16 * BAR
  private scroll = $('scroll')
  private dragging = false
  private paints = new Map<HTMLCanvasElement, { clip: Clip; track: Channel }>()
  private painting = false
  private peak = -90

  constructor(
    private editor: Editor,
    private buses: () => void,
  ) {
    this.scroll.onscroll = () => this.paint()
    $('arrange').onpointerdown = (e) => this.down(e)
    $('arrange').onclick = (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-flag]')
      if (!el) return
      const key = el.closest<HTMLElement>('[data-id]')?.dataset.id
      const track = editor.project.tracks.find((t) => t.id === key)!
      const prop = el.dataset.flag as 'mute' | 'solo'
      void editor.edit({ op: 'mix', track: track.id, [prop]: !track[prop] })
    }
    $('arrange').onkeydown = (e) => {
      const clip = (e.target as HTMLElement).closest<HTMLElement>('[data-clip]')
      if (clip && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault()
        e.stopPropagation()
        editor.focus({ clip: clip.dataset.clip, panel: 'notes' })
      }
    }
    click('master', (e) => {
      if (!(e.target as HTMLElement).closest('input,button')) editor.focus({ track: 'master' })
    })
    click('snap', () => active('snap', (editor.snap = !editor.snap)))
    for (const name of ['cut', 'pointer'])
      click(name, () => {
        editor.cut = name === 'cut'
        active('cut', editor.cut)
        active('pointer', !editor.cut)
        $('arrange').classList.toggle('cutting', editor.cut)
      })
    click('duplicate', () => editor.clip && editor.edit({ op: 'duplicate', clip: editor.clip.id }))
    click('delete', () => editor.clip && editor.edit({ op: 'remove', clip: editor.clip.id }))
    click('minus', () => {
      editor.zoom = Math.max(1, editor.zoom / 1.5)
      this.draw()
    })
    click('plus', () => {
      editor.zoom = Math.min(24, editor.zoom * 1.5)
      this.draw()
    })
    new ResizeObserver(() => {
      if (!this.dragging) this.draw()
    }).observe(this.scroll)
    editor.onRender(() => this.draw())
    editor.onMeter((m) => this.update(m))
    editor.onView((v) => {
      if (v.track) {
        const row = document.querySelector<HTMLElement>('.strip.primary-track')
        if (row && row.offsetParent === $('arrange')) {
          if (row.offsetTop < this.scroll.scrollTop + 31) this.scroll.scrollTop = row.offsetTop - 31
          else if (row.offsetTop + row.clientHeight > this.scroll.scrollTop + this.scroll.clientHeight)
            this.scroll.scrollTop = row.offsetTop + row.clientHeight - this.scroll.clientHeight
        }
      }
      if (v.bars) {
        const [a, b] = v.bars
        editor.zoom = clamp(this.total / BAR / (b - a + 1), 1, 24)
        this.draw()
        this.scroll.scrollLeft = (((a - 1) * BAR) / this.total) * $('ruler').offsetWidth
      }
    })
  }
  private down(e: PointerEvent) {
    const el = e.target as HTMLElement
    if (e.button !== 0 || el.closest('button,input')) return
    const lane = el.closest<HTMLElement>('.lane,.strip'),
      node = el.closest<HTMLElement>('[data-clip]')
    const ruler = $('ruler').getBoundingClientRect()
    const quant = (n: number) =>
      this.editor.snap ? Math.round(n / +input('grid').value) * +input('grid').value : Math.round(n)
    const cursor = quant(((e.clientX - ruler.left) * this.total) / ruler.width)
    if (!lane) {
      if (el.closest('#ruler')) void this.editor.seek(cursor).catch(report)
      return
    }
    const key = lane.dataset.lane || lane.dataset.id!
    if (!node) {
      this.editor.selectTrack(
        key,
        !!lane.dataset.id && e.shiftKey,
        !!lane.dataset.id && (e.ctrlKey || e.metaKey),
      )
      if (lane.dataset.lane) void this.editor.seek(cursor).catch(report)
      return
    }
    const clip = this.editor.project.tracks
      .find((t) => t.id === key)!
      .clips.find((c) => c.id === node.dataset.clip)!
    if (this.editor.cut) {
      void this.editor.edit({ op: 'split', clip: clip.id, tick: cursor })
      return
    }
    let dest = clip.tick
    this.dragging = true
    node.setPointerCapture(e.pointerId)
    node.onpointermove = (move) => {
      if (this.editor.locked || Math.abs(move.clientX - e.clientX) < 3) return
      dest = Math.max(0, quant(clip.tick + ((move.clientX - e.clientX) * this.total) / ruler.width))
      node.style.left = (dest / this.total) * 100 + '%'
    }
    node.onpointerup = (up) => {
      this.dragging = false
      const other =
        document.elementFromPoint(up.clientX, up.clientY)?.closest<HTMLElement>('.lane')?.dataset.lane || key
      if (dest !== clip.tick || other !== key)
        void this.editor.edit({ op: 'move', clip: clip.id, track: other, tick: dest })
      else {
        const now = performance.now()
        const edit = (this.last?.id === clip.id && now - this.last.time < 420) || el.closest('.clip-edit')
        this.last = edit ? undefined : { id: clip.id, time: now }
        this.editor.focus({ clip: clip.id, panel: edit && clip.type === 'pattern' ? 'notes' : undefined })
      }
    }
    node.onpointercancel = () => {
      this.dragging = false
      this.draw()
    }
  }
  private last?: { id: string; time: number }
  private draw() {
    const { project: p, selected, zoom, clipId } = this.editor
    this.total = BAR * Math.max(16, Math.ceil(tickAt(duration(p), p.bpm) / BAR))
    const width = this.scroll.clientWidth - document.querySelector<HTMLElement>('.tracktop')!.clientWidth
    const actual = Math.max(32, width * zoom, (this.total / BAR) * 7)
    const arrange = $('arrange')
    arrange.style.width = `calc(var(--head) + ${Math.floor(actual)}px)`
    arrange.style.setProperty('--bar', (100 * BAR) / this.total + '%')
    const layouts = p.tracks.map((t) => layoutClips(t.clips, p.bpm))
    const heights = layouts.map(({ rows }) => Math.max(72, rows * 40 + 6))
    arrange.style.height = `max(100%, ${31 + heights.reduce((a, b) => a + b, 0)}px)`
    arrange.style.gridTemplateRows = '31px ' + heights.map((h) => 'minmax(' + h + 'px, 1fr)').join(' ')
    const selectedTracks = this.editor.selectedTracks
    button('merge').disabled = p.tracks.length < 2 || this.editor.locked
    active('merge', selectedTracks.length > 1)
    $('count').textContent = String(p.tracks.length)
    const step = 2 ** Math.max(0, Math.ceil(Math.log2(29 / ((actual * BAR) / this.total))))
    let html = '<div class="corner">BARS <span>·</span> BEATS</div><div class="ruler" id="ruler">'
    for (let i = 0; i < this.total / BAR; i += step)
      html += `<span style="left:${(100 * i * BAR) / this.total}%">${i + 1}</span>`
    html += '<div id="loopRegion" hidden></div></div>'
    const solo = p.tracks.some((t) => t.solo)
    const entries: { track: Channel; clip: Clip }[] = []
    for (const [index, track] of p.tracks.entries()) {
      const on = selectedTracks.includes(track.id)
      const layout = layouts[index]
      html +=
        strip(track, on, track.id === selected, index) +
        `<div data-lane="${track.id}" class="lane ${on ? 'selected' : ''} ${track.mute || (solo && !track.solo) ? 'dim' : ''}" style="--c:${palette[track.kind][0]}">`
      for (const clip of track.clips) {
        const percent = (100 * clipTicks(clip, p.bpm)) / this.total
        const line = layout.lines.get(clip.id) || 0
        const stacked = layout.rows > 1
        const color = clip.type === 'pattern' ? palette[clip.instrument][0] : palette.audio[0]
        const rowStyle = stacked
          ? `--c:${color};top:calc(${(100 * line) / layout.rows}% + 3px);bottom:calc(${(100 * (layout.rows - line - 1)) / layout.rows}% + 3px);`
          : ''
        html += `<div data-clip="${clip.id}" role="button" tabindex="0" title="${escape(clip.label)}${clip.type === 'pattern' ? ' · Double-click to edit notes' : ''}"
         class="clip ${clipId === clip.id ? 'focus' : ''}" style="${rowStyle}left:${(100 * clip.tick) / this.total}%;width:max(4px, calc(${percent}% - 3px))">
          <b>${escape(clip.label)}</b>${clip.type === 'pattern' && (actual * percent) / 100 > 96 ? '<span class="clip-edit">' + icon('Piano', 13) + '</span>' : ''}<canvas></canvas></div>`
        entries.push({ track, clip })
      }
      html += '</div>'
    }
    if (!p.tracks.length)
      html +=
        '<div class="empty"><strong>Start a new song</strong><p>Drop audio or MIDI here or add a track.</p><button id="emptyAdd" class="primary">+ Add track</button></div>'
    arrange.innerHTML = html + '<div id="head"></div><div id="caret"></div>'
    if (!p.tracks.length) click('emptyAdd', () => button('add').click())
    this.paints.clear()
    arrange.querySelectorAll('canvas').forEach((el, i) => this.paints.set(el, entries[i]))
    $('master').innerHTML =
      `<div class="strip ${selected === 'master' ? 'selected' : ''}" style="--c:var(--mint)">${icon('SlidersVertical')}<strong>Master</strong>${fader(p.master)}</div>
      <div class="meter"><div id="level"></div></div><span id="peak"></span><button id="buses">${icon('Workflow')}Buses · ${p.buses.length}</button>`
    click('buses', this.buses)
    button('duplicate').disabled = button('delete').disabled = !this.editor.clip || this.editor.locked
    for (const f of document.querySelectorAll<HTMLInputElement>('[data-volume]')) {
      let queued = 0
      f.disabled = this.editor.locked
      f.oninput = () => {
        if (this.editor.meter.playing && !queued) {
          queued = requestAnimationFrame(() => {
            queued = 0
            if (f.isConnected)
              void this.editor.api
                .previewGain(p.id, this.editor.state.revision, f.dataset.volume!, f.valueAsNumber)
                .catch(report)
          })
        }
        f.style.setProperty('--v', ((+f.value + 60) / 66) * 100 + '%')
        f.nextElementSibling!.textContent = f.value + ' dB'
      }
      f.onchange = () => {
        cancelAnimationFrame(queued)
        queued = 0
        void this.editor.edit({ op: 'mix', track: f.dataset.volume!, db: f.valueAsNumber })
      }
    }
    this.update(this.editor.meter)
    this.paint()
  }
  private paint() {
    if (this.painting) return
    this.painting = true
    requestAnimationFrame(() => {
      this.painting = false
      const area = this.scroll.getBoundingClientRect()
      for (const [el, { track, clip }] of this.paints) {
        const box = el.getBoundingClientRect()
        if (box.right < area.left || box.left > area.right || box.bottom < area.top || box.top > area.bottom)
          continue
        const wave = this.editor.state.waves[clip.id]
        if (!wave?.length) continue
        const { g, w, h } = canvasSize(el)
        const portion = clip.type === 'audio' ? clip.lengthFrames / clip.asset.frames : 1
        const offset = clip.type === 'audio' ? clip.offsetFrames / clip.asset.frames : 0
        const max = Math.max(10, ...wave)
        g.fillStyle = getComputedStyle(el).getPropertyValue('--c').trim() || palette[track.kind][0]
        for (let x = 0; x < w; x += 3) {
          const first = Math.floor(wave.length * (offset + (portion * x) / w))
          const last = Math.ceil(wave.length * (offset + (portion * (x + 3)) / w))
          let v = 0
          for (let j = first; j < last && j < wave.length; j++) v = Math.max(v, wave[j])
          const height = Math.max(1.5, (v / max) ** 0.76 * (h - 6))
          g.fillRect(x, (h - height) / 2, 2, height)
        }
        this.paints.delete(el)
      }
    })
  }
  private update(m: Meter) {
    if (!$('ruler')) return
    const x = $('ruler').offsetLeft + ($('ruler').offsetWidth * this.editor.tick) / this.total
    $('head').style.left = $('caret').style.left = x + 'px'
    const region = $('loopRegion')
    region.hidden = !m.cycleEnd
    if (m.cycleEnd) {
      const first = tickAt(m.cycleStart, this.editor.project.bpm)
      region.style.left = (first * 100) / this.total + '%'
      region.style.width = ((tickAt(m.cycleEnd, this.editor.project.bpm) - first) * 100) / this.total + '%'
    }
    if (
      m.playing &&
      (x - this.scroll.scrollLeft > this.scroll.clientWidth ||
        x < this.scroll.scrollLeft + $('ruler').offsetLeft)
    )
      this.scroll.scrollLeft = x - $('ruler').offsetLeft
    this.peak = m.playing ? Math.max(20 * Math.log10(m.peak || 0.00001), this.peak - 2) : -100
    $('peak').textContent = this.peak <= -60 ? '−∞ dB' : this.peak.toFixed(1) + ' dB'
    $('level').style.setProperty('--empty', clamp((-this.peak / 60) * 100, 0, 100) + '%')
  }
}
