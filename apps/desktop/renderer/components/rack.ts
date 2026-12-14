import { builtinIds, devices, type Dial } from '../../../../packages/model/devices'
import { findChannel, type Effect } from '../../../../packages/model/project'
import type { Editor } from '../editor'
import {
  $,
  active,
  bind,
  button,
  choice,
  click,
  close,
  escape,
  format,
  icon,
  input,
  open,
  palette,
  select,
  toast,
} from '../ui'

type Control = [string, Dial]
function knob([key, d]: Control, value: number, name: string) {
  const title = escape(d.label)
  return `<label class="knob" title="${title} · Drag to adjust, double-click to reset">
    <span>${title}</span><div class="dial" style="--turn:${(282 * (value - d.min)) / (d.max - d.min)}deg"><div></div></div>
    <b>${format(value)}${d.unit}</b>
    <input aria-label="${escape(name)} ${title}" data-knob="${key}" type="range" min="${d.min}" max="${d.max}" value="${value}" step="${d.step}">
  </label>`
}
function curve(p: Record<string, number>) {
  const [low, mid, high] = [p.Low, p.Mid, p.High].map((x) => 40 - x * 2.8)
  const d = `M0 ${low} C48 ${low}, 49 ${mid}, 90 ${mid} S142 ${high}, 180 ${high}`
  return `<svg class="eqplot" viewBox="0 0 180 80" preserveAspectRatio="none" aria-label="Three-band EQ shape">
    <path d="M0 20H180 M0 40H180 M0 60H180 M45 0V80 M90 0V80 M135 0V80" stroke="#ffffff12" fill="none"/>
    <path d="${d} V80H0 Z" fill="var(--c)" opacity=".1"/>
    <path d="${d}" stroke="var(--c)" stroke-width="2" fill="none"/></svg>`
}

export class Rack {
  constructor(private editor: Editor) {
    editor.onRender(() => this.draw())
    click('effectsTab', () => editor.focus({ panel: 'effects' }))
    click('notesTab', () => {
      const clip =
        editor.clip?.type === 'pattern' ? editor.clip : editor.track.clips.find((c) => c.type === 'pattern')
      if (clip) editor.focus({ clip: clip.id, panel: 'notes' })
      else toast('Choose a note clip or use + to create one.')
    })
    click('settings', () => this.settings())
    click('route', () => this.settings())
    click('vst', () => this.plugins())
    click('collapse', () => {
      editor.collapsed = !editor.collapsed
      editor.render()
    })
  }
  private controls(f: Effect): Control[] {
    if (f.type !== 'vst3') return Object.entries(devices[f.type].controls)
    const plugin = this.editor.state.plugins.find((p) => p.key === f.plugin.key)
    return Object.keys(f.params).map((key) => {
      const c = plugin?.controls.find((x) => x.id === key)
      return [
        key,
        { label: c?.name || key, min: 0, max: 1, step: 0.001, unit: '', initial: c?.value ?? f.params[key] },
      ]
    })
  }
  private draw() {
    const { track: t, project, collapsed, panel, locked } = this.editor
    const notes = panel === 'notes'
    $('selected').textContent = t.name
    $('selected').style.color = palette[t.kind][0]
    $('notesTab').classList.toggle('current', notes && !collapsed)
    $('effectsTab').classList.toggle('current', !notes && !collapsed)
    button('notesTab').disabled = !t.clips.some((c) => c.type === 'pattern')
    button('notesTab').title = button('notesTab').disabled
      ? 'Select a track with a note clip'
      : 'Piano roll · N'
    button('collapse').title = collapsed ? 'Show panel' : 'Collapse panel'
    button('collapse').style.transform = collapsed ? 'rotate(180deg)' : ''
    $('route').hidden = t.kind === 'master'
    $('route').innerHTML = icon('Cable', 14) + '<span>' + escape(findChannel(project, t.out).name) + '</span>'
    button('route').title = 'Output and channel settings'
    button('vst').disabled = locked
    const rack = $('devices')
    rack.hidden = notes || collapsed
    if (rack.hidden) return
    rack.innerHTML =
      t.fx
        .map((f, i) => {
          const isPlugin = f.type === 'vst3'
          const name = isPlugin ? f.plugin.name : devices[f.type].name
          const controls = this.controls(f)
          return `<article class="device ${f.enabled ? '' : 'off'}" data-device="${f.id}">
        <div class="line">
          <button id="power${i}" title="${f.enabled ? 'Bypass' : 'Enable'} ${escape(name)}" aria-pressed="${f.enabled}">${icon('Power')}</button>
          <strong>${escape(name)}</strong><div class="spacer"></div>
          ${isPlugin ? `<button id="parameters${i}" title="All parameters">${icon('SlidersHorizontal')}</button>` : ''}
          <button id="removeFx${i}" title="Remove ${escape(name)}">${icon('X')}</button>
        </div>
        <div class="devicebody">
          ${f.type === 'eq' ? curve(f.params) : ''}
          ${
            controls.length
              ? controls
                  .slice(0, 4)
                  .map((c) => knob(c, f.params[c[0]], name))
                  .join('')
              : '<small>No controls</small>'
          }
        </div>
      </article>`
        })
        .join('') + `<button id="newfx">${icon('Plus', 20)}Add FX</button>`
    click('newfx', () => this.add())
    t.fx.forEach((f, i) => {
      const root = rack.querySelectorAll<HTMLElement>('.device')[i]
      const controls = new Map(this.controls(f))
      const edit = (changes: { enabled?: boolean; params?: Record<string, number> }) =>
        this.editor.edit({ op: 'setEffect', track: t.id, effect: f.id, ...changes })
      click('power' + i, () => edit({ enabled: !f.enabled }))
      click('removeFx' + i, () => this.editor.edit({ op: 'removeEffect', track: t.id, effect: f.id }))
      if (f.type === 'vst3') click('parameters' + i, () => this.parameters(f))
      for (const el of root.querySelectorAll<HTMLInputElement>('input')) {
        const key = el.dataset.knob!,
          def = controls.get(key)!
        el.oninput = () => {
          const v = el.valueAsNumber
          const parent = el.parentElement!
          parent
            .querySelector<HTMLElement>('.dial')!
            .style.setProperty('--turn', (282 * (v - def.min)) / (def.max - def.min) + 'deg')
          parent.querySelector('b')!.textContent = format(v) + def.unit
          if (f.type === 'eq') root.querySelector('.eqplot')!.outerHTML = curve({ ...f.params, [key]: v })
        }
        el.onpointerdown = (e) => {
          if (e.button !== 0 || el.disabled) return
          e.preventDefault()
          el.setPointerCapture(e.pointerId)
          const start = el.valueAsNumber
          const reset = () => {
            el.onpointermove = null
            el.onpointerup = null
            el.onpointercancel = null
          }
          el.onpointermove = (move) => {
            const diff = move.clientX - e.clientX + e.clientY - move.clientY
            el.value = String(start + (diff * (def.max - def.min)) / (move.shiftKey ? 1250 : 125))
            el.dispatchEvent(new Event('input'))
          }
          el.onpointerup = () => {
            reset()
            if (el.valueAsNumber !== start) el.dispatchEvent(new Event('change'))
          }
          el.onpointercancel = () => {
            reset()
            el.value = String(start)
            el.dispatchEvent(new Event('input'))
          }
        }
        el.onchange = () => void edit({ params: { [key]: el.valueAsNumber } })
        el.ondblclick = () => void edit({ params: { [key]: def.initial } })
      }
    })
    if (locked)
      rack
        .querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button')
        .forEach((el) => (el.disabled = true))
  }
  private parameters(f: Extract<Effect, { type: 'vst3' }>) {
    const track = this.editor.track.id
    const controls = this.controls(f)
    open(
      f.plugin.name,
      `<p>${escape(f.plugin.vendor)} · ${escape(f.plugin.version)} · Normalized values</p>
      <div class="params">${controls.map(([key, d]) => `<label>${escape(d.label)}<input type="number" data-param="${key}" min="0" max="1" step=".001" value="${f.params[key]}"></label>`).join('')}</div>
      <button class="primary" id="saveParams">Apply</button>`,
    )
    click('saveParams', async () => {
      const params = Object.fromEntries(
        [...document.querySelectorAll<HTMLInputElement>('[data-param]')].map((el) => [
          el.dataset.param!,
          el.valueAsNumber,
        ]),
      )
      if (await this.editor.edit({ op: 'setEffect', track, effect: f.id, params })) close()
    })
  }
  private add() {
    const track = this.editor.track.id
    open(
      'Add an effect',
      builtinIds
        .map(
          (type) =>
            `<button class="choice feature" id="fx-${type}"><strong>${devices[type].name}</strong><small>${devices[type].description}</small></button>`,
        )
        .join('') + choice('addPlugin', 'PlugZap', 'Browse VST3 effects'),
    )
    for (const type of builtinIds)
      click('fx-' + type, async () => {
        if (await this.editor.edit({ op: 'effect', track, type, add: true })) {
          close()
          $('devices').scrollLeft = $('devices').scrollWidth
        }
      })
    click('addPlugin', () => this.plugins())
  }
  private plugins() {
    const { plugins } = this.editor.state
    const track = this.editor.track.id
    open(
      'VST3 effects',
      `<p>Choose a stereo effect for ${escape(this.editor.track.name)}. Only register plug-ins you trust.</p>
      ${plugins.map((p, i) => choice('insert' + i, 'PlugZap', p.name + ' · ' + p.vendor)).join('')}
      <button id="register" class="primary">${icon('Plus')}Register a .vst3 file</button>`,
    )
    click('register', async () => {
      button('register').disabled = true
      try {
        await this.editor.api.registerPlugin()
        if ($('register')) this.plugins()
      } finally {
        if ($('register')) button('register').disabled = false
      }
    })
    plugins.forEach((p, i) =>
      click('insert' + i, async () => {
        await this.editor.api.insertPlugin(p.key, track)
        close()
        this.editor.focus({ track, panel: 'effects' })
        $('devices').scrollLeft = $('devices').scrollWidth
      }),
    )
  }
  settings() {
    const t = this.editor.track
    const isMaster = t.kind === 'master'
    const track = this.editor.project.tracks.includes(t)
    const outputs = [this.editor.project.master, ...this.editor.project.buses]
    open(
      track ? 'Track settings' : isMaster ? 'Master settings' : 'Bus settings',
      `
      <label>Name<input id="channelName" type="text" value="${escape(t.name)}" maxlength="128" ${isMaster ? 'readonly' : ''}></label>
      <div class="pair"><label>Gain (dB)<input id="gain" type="number" value="${t.db}" step=".5" min="-60" max="6"></label>
      <label>Pan (−100 to 100)<input id="pan" type="number" value="${format(t.pan * 100)}" min="-100" max="100"></label></div>
      ${track ? `<label>Output<select id="routing">${outputs.map((d) => `<option value="${d.id}" ${t.out === d.id ? 'selected' : ''}>${escape(d.name)}</option>`).join('')}</select></label>` : ''}
      <div class="line"><button id="channelMute">Mute</button><div class="spacer"></div>
      ${!isMaster ? '<button id="removeChannel" class="danger">Remove channel</button>' : ''}</div>
      <button class="primary" id="applyChannel">Apply</button>`,
    )
    let mute = t.mute
    active('channelMute', mute)
    click('channelMute', () => active('channelMute', (mute = !mute)))
    click('applyChannel', async () => {
      if (
        await this.editor.edit({
          op: 'mix',
          track: t.id,
          name: input('channelName').value,
          db: input('gain').valueAsNumber,
          pan: input('pan').valueAsNumber / 100,
          mute,
          out: track ? select('routing').value : 'master',
        })
      )
        close()
    })
    if (!isMaster)
      click('removeChannel', () => {
        open(
          'Remove ' + t.name + '?',
          `<p>${track ? 'This also removes its clips and effects.' : 'Tracks on this bus will go to the master.'} You can undo this edit.</p>
        <button class="outline danger" id="removeNow">Remove</button>`,
        )
        bind({ removeNow: () => this.editor.edit({ op: 'removeTrack', track: t.id }) })
      })
  }
  buses() {
    const p = this.editor.project
    open(
      'Buses',
      `<p>Apply effects to a group of tracks. Use each track’s output selector to route it here.</p>
      ${p.buses.map((t, i) => choice('selectBus' + i, 'Workflow', t.name + ' · ' + p.tracks.filter((tr) => tr.out === t.id).length + ' routed')).join('')}
      <label>New bus<input id="busName" value="Bus ${p.buses.length + 1}" maxlength="128"></label>
      <button class="primary" id="createBus">${icon('Plus')}Create bus</button>`,
    )
    for (const [i, b] of p.buses.entries())
      click('selectBus' + i, () => {
        close()
        this.editor.focus({ track: b.id, panel: 'effects' })
      })
    click('createBus', async () => {
      if (await this.editor.edit({ op: 'bus', name: input('busName').value })) {
        close()
        this.editor.focus({ panel: 'effects' })
      }
    })
  }
}
