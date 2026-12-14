import { RATE, clipFrames, frameAt } from '../../../../packages/model/project'
import type { Editor } from '../editor'
import { $, active, button, click, close, escape, icon, input, open, select } from '../ui'

const pad = (n: number, len = 2) => String(Math.floor(n)).padStart(len, '0')
const options = (values: string[], value: string) =>
  values
    .map((v) => `<option value="${escape(v)}" ${v === value ? 'selected' : ''}>${escape(v)}</option>`)
    .join('')

export class Transport {
  constructor(private editor: Editor) {
    const api = editor.api
    click('play', () =>
      editor.meter.recording ? api.record() : api.transport(editor.meter.playing ? 'pause' : 'play'),
    )
    click('home', () => api.transport('home'))
    click('loop', () => api.transport('loop'))
    click('finishRecording', () => button('record').click())
    click('metronome', () => api.transport('click'))
    click('cycle', () => {
      const { clip, project, meter } = editor
      if (!clip) return
      const start = frameAt(clip.tick, project.bpm),
        end = start + clipFrames(clip, project.bpm)
      if (meter.cycleEnd === end && meter.cycleStart === start) return api.transport('loop')
      return api.transport('cycle', start, end)
    })
    click('record', async () => {
      button('record').disabled = true
      try {
        await api.record()
      } finally {
        this.locks()
      }
    })
    click('undo', () => api.history('undo'))
    click('redo', () => api.history('redo'))
    click('audioSetup', () => this.audio())
    input('bpm').onchange = () => void editor.edit({ op: 'tempo', bpm: input('bpm').valueAsNumber })
    input('bpm').onkeydown = (e) => {
      if (e.key === 'Escape') input('bpm').value = String(editor.project.bpm)
      if (e.key === 'Enter' || e.key === 'Escape') input('bpm').blur()
    }
    editor.onRender(() => {
      input('bpm').value = String(editor.project.bpm)
      const { device, warnings, recovering } = editor.state
      const info = [...warnings]
      if (recovering) info.unshift('Reconnecting to the audio engine…')
      else if (!device.connected) info.unshift('No 48 kHz output. Choose an audio device to enable playback.')
      $('notice').textContent = info.join('  ·  ')
      $('notice').hidden = !info.length
      $('audioSetup').classList.toggle('missing', !device.connected)
      this.locks()
      this.review()
    })
    let playing = false,
      recording = false,
      loop = false,
      cycle = false,
      metronome = false,
      level = -100
    editor.onMeter((m) => {
      const sec = m.frame / RATE
      $('clock').innerHTML =
        pad(sec / 60) + ':' + pad(sec % 60) + '<span>.' + pad((sec * 1000) % 1000, 3) + '</span>'
      if (playing !== m.playing || recording !== m.recording) {
        playing = m.playing
        recording = m.recording
        $('play').innerHTML = icon(recording ? 'Square' : playing ? 'Pause' : 'Play')
        $('play').setAttribute('aria-label', recording ? 'Stop recording' : playing ? 'Pause' : 'Play')
        $('record').innerHTML = icon(recording ? 'Square' : 'Circle')
        $('record').title = recording ? 'Stop recording · R' : 'Record from microphone · R'
        active('record', recording)
        this.locks()
      }
      if (loop !== m.loop) active('loop', (loop = m.loop))
      if (cycle !== !!m.cycleEnd) active('cycle', (cycle = !!m.cycleEnd))
      if (metronome !== m.click) active('metronome', (metronome = m.click))
      $('metronome').classList.toggle('pulse', m.clickPeak > 0.05)
      $('recording').hidden = !m.recording
      if (m.recording) {
        level = Math.max(20 * Math.log10(m.inputPeak || 0.00001), level - 2)
        $('livePeak').style.width = Math.max(0, Math.min(100, 100 + (level / 60) * 100)) + '%'
        $('inputDB').textContent = level <= -60 ? '−∞ dBFS' : level.toFixed(1) + ' dBFS'
        $('inputDB').classList.toggle('danger', level >= -0.1)
      } else level = -100
    })
  }
  private locks() {
    const { locked, state, meter } = this.editor
    button('undo').disabled = locked || !state.canUndo
    button('redo').disabled = locked || !state.canRedo
    for (const id of ['add', 'save', 'export', 'import', 'stems', 'settings', 'route', 'cut', 'vst'])
      button(id).disabled = locked
    for (const id of ['audioSetup', 'home', 'loop', 'project'])
      button(id).disabled = meter.recording || state.recovering
    button('cycle').disabled = !this.editor.clip || meter.recording || state.recovering
    button('metronome').disabled = meter.recording || state.recovering
    button('record').disabled = !!state.preview || state.recovering
    input('bpm').disabled = locked
  }
  private review() {
    const p = this.editor.state.preview,
      review = $('review')
    review.hidden = !p
    if (!p) {
      review.replaceChildren()
      return
    }
    review.innerHTML = `<button id="changes" title="Review changes">${icon('Sparkles', 14)}<span>${escape(p.title)}</span>${icon('ChevronDown', 13)}</button>
      <div class="spacer"></div>
      <button id="compare" class="outline" title="Switch between original and proposed mix">${p.audition ? 'B · Preview' : 'A · Original'}</button>
      <button id="discard">Discard</button><button id="apply" class="primary">${icon('Check', 14)}Apply</button>`
    click('changes', () =>
      open(
        'Proposed changes',
        `<p>${escape(p.title)}</p><div class="results">${p.summary.map((s) => `<div class="change">${escape(s)}</div>`).join('')}</div>
      <p>Use A/B to compare versions. Applying creates one undo step. This preview expires at ${new Date(p.expiresAt).toLocaleTimeString('en-US')}.</p>`,
      ),
    )
    click('compare', () => this.editor.api.review(p.id, 'toggle'))
    click('apply', () => this.editor.api.review(p.id, 'commit'))
    click('discard', () => this.editor.api.review(p.id, 'cancel'))
  }
  private audio() {
    const { device: d } = this.editor.state
    open(
      'Audio devices',
      `
      <label>Output<select id="output"><option value="">System default</option>${options(d.outputs, d.name)}</select></label>
      <label>Recording input<select id="input"><option value="">System default</option>${options(d.inputs, d.input)}</select></label>
      <label>Buffer size<select id="buffer">${options(['128', '256', '512', '1024'], String(d.buffer))}</select></label>
      <p>${d.connected ? 'Connected to ' + escape(d.name) + ' · ' + d.rate / 1000 + ' kHz' : 'Choose a device that supports 48 kHz.'}<br>
      Recording uses the first input channel. The microphone only opens while recording.</p>
      <button class="primary" id="setDevice">Apply</button>`,
    )
    click('setDevice', async () => {
      await this.editor.api.device(select('output').value, select('input').value, +select('buffer').value)
      close()
    })
  }
}
