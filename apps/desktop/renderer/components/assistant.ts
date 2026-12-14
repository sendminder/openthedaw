import { planCommand, type Picker } from '../../../../packages/model/intent'
import type { PublicEdit } from '../../../../packages/model/commands'
import { navigate } from '../../../../packages/model/intent/view'
import { normalize } from '../../../../packages/model/intent/lexicon'
import { targets, trackOnly } from '../../../../packages/model/intent/targets'
import { variationControls } from './variations'
import { trackPicker } from './track-picker'
import { CommandEngine } from './command-engine'
import { editSummary } from './edit-summary'
import { BAR, type Project } from '../../../../packages/model/project'
import type { Editor } from '../editor'
import { $, button, click, escape, icon, palette } from '../ui'

function artwork() {
  const g = $<HTMLCanvasElement>('aura').getContext('2d')!
  const glow = g.createRadialGradient(400, 160, 0, 400, 160, 360)
  glow.addColorStop(0, '#58debc17')
  glow.addColorStop(1, '#58debc00')
  g.fillStyle = glow
  g.fillRect(0, 0, 800, 320)
  g.globalCompositeOperation = 'lighter'
  const line = g.createLinearGradient(0, 0, 800, 0)
  line.addColorStop(0, '#58ead100')
  line.addColorStop(0.27, '#48d4b15c')
  line.addColorStop(0.58, '#84eac966')
  line.addColorStop(0.8, '#69d1f551')
  line.addColorStop(1, '#7ed0fe00')
  g.strokeStyle = line
  g.lineWidth = 1.6
  for (let i = 0; i < 43; i++) {
    const shift = i / 42
    g.beginPath()
    for (let x = 0; x <= 800; x += 2) {
      const u = x / 800,
        env = Math.sin(u * Math.PI) ** 1.65
      const shape =
        72 * Math.sin(u * 11 + shift * 3.8) +
        37 * Math.cos(u * 17 - shift * 3) +
        20 * Math.sin(u * 28 + shift * 4)
      g.lineTo(x, 160 + env * shape)
    }
    g.stroke()
  }
}

export class Assistant {
  private projectId: string
  private engine: CommandEngine
  private pending = false
  private chooser?: { host: HTMLElement; choice: Picker; revision: number }
  private live?: { id: string; host: HTMLElement; tick: number; revision: number }
  private next?: string
  private previous = ''
  private prompt = $<HTMLTextAreaElement>('prompt')
  constructor(private editor: Editor) {
    this.projectId = editor.project.id
    artwork()
    this.engine = new CommandEngine(editor)
    click('merge', () => {
      editor.focus({ panel: 'assistant' })
      void this.ask('Merge tracks', true)
    })
    let listening = false
    editor.onMeter((m) => {
      if (m.playing === listening) return
      listening = m.playing
      $('chatListen').innerHTML = listening ? icon('Pause', 14) + 'Pause' : icon('Play', 14) + 'Listen'
      $('chatListen').title = listening ? 'Pause playback' : 'Listen from the edit'
    })
    click('chatListen', async () => {
      if (editor.meter.playing) return editor.api.transport('pause')
      const preview = editor.state.preview
      if (!preview) return
      await editor.seek(this.live?.id === preview.id ? this.live.tick : (editor.clip?.tick ?? editor.tick))
      await editor.api.transport('play')
    })
    click('chatCompare', () => this.review('toggle'))
    click('chatApply', () => this.review('commit'))
    click('chatDiscard', () => this.review('cancel'))
    this.prompt.oninput = () => {
      this.next = undefined
      this.updateReview()
    }
    this.prompt.onkeydown = (e) => {
      if (e.isComposing) return
      if (e.key === 'ArrowUp' && !this.prompt.value && this.previous) {
        e.preventDefault()
        this.prompt.value = this.previous
        this.prompt.select()
        return
      }
      if (e.key === 'Escape') {
        this.prompt.blur()
        return
      }
      if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
        e.preventDefault()
        void this.ask(this.prompt.value)
      }
    }
    $('ask').onsubmit = (e) => {
      e.preventDefault()
      void this.ask(this.prompt.value)
    }
    document.querySelectorAll<HTMLButtonElement>('[data-ask]').forEach((el) => {
      el.onclick = () => {
        if (this.engine.local) return void this.ask(el.dataset.ask!)
        this.prompt.value = el.dataset.ask!
        this.prompt.focus()
      }
    })
    editor.onRender(() => {
      if (this.projectId !== editor.project.id) {
        this.projectId = editor.project.id
        this.engine.reset()
        this.previous = ''
        $('messages')
          .querySelectorAll('.bubble')
          .forEach((el) => el.remove())
        $('welcome').hidden = false
        this.prompt.value = ''
        this.live = undefined
        this.chooser = undefined
        this.next = undefined
      }
      if (this.chooser && (this.chooser.revision !== editor.state.revision || editor.state.preview))
        this.dismiss('Selection closed.')
      this.updateReview()
      const t = editor.track
      const count = editor.selectedTracks.length
      const scope = count > 1 ? count + ' tracks' : t.name + (editor.clip ? ' · ' + editor.clip.label : '')
      $('commandTarget').innerHTML =
        icon(count > 1 ? 'Merge' : palette[t.kind][1], 13) + '<span>' + escape(scope) + '</span>'
      $('commandTarget').style.color = count > 1 ? 'var(--mint)' : palette[t.kind][0]
      $('commandTarget').title = 'Selection · ' + scope
      const { audioSharing, allowEdits } = editor.state
      $('mode').classList.toggle('granted', audioSharing || allowEdits)
      $('mode').title =
        'MCP · Direct edits ' +
        (allowEdits ? 'on' : 'off') +
        ' · WAV sharing ' +
        (audioSharing ? 'on' : 'off')
    })
  }
  permissions() {
    this.engine.settings()
  }
  private say(message: string, user = false) {
    const el = document.createElement('div')
    el.className = 'bubble' + (user ? ' user' : '')
    el.textContent = message
    $('welcome').hidden = true
    $('messages').append(el)
    $('messages').scrollTop = $('messages').scrollHeight
    return el
  }
  private updateReview() {
    const { preview, revision } = this.editor.state
    const root = $('chatReview')
    root.hidden = !preview
    if (this.live && this.live.id !== preview?.id) {
      this.live.host.querySelector('.variations')?.remove()
      const status = document.createElement('small')
      status.className = 'review-status'
      status.textContent = revision > this.live.revision ? 'Applied' : 'Discarded'
      this.live.host.append(status)
      this.live = undefined
    }
    if (!preview) {
      this.next = undefined
      return
    }
    $('previewLabel').textContent = preview.title
    $('previewLabel').title = preview.title
    $('chatCompare').textContent = preview.audition ? 'B · Preview' : 'A · Original'
    $('nextHint').hidden = !this.next
    $('chatApply').textContent = this.next ? 'Apply & run' : 'Apply'
    $('chatDiscard').textContent = this.next ? 'Discard & run' : 'Discard'
    $('chatListen').hidden = !!this.next
  }
  private async review(decision: 'commit' | 'cancel' | 'toggle') {
    const preview = this.editor.state.preview
    if (!preview) return
    const next = this.next
    await this.editor.api.review(preview.id, decision)
    if (decision !== 'toggle' && next && this.prompt.value.trim() === next) await this.ask(next)
  }
  private dismiss(message: string) {
    if (!this.chooser) return
    this.chooser.host.classList.remove('picker')
    this.chooser.host.textContent = message
    this.chooser = undefined
  }
  private pick(reply: HTMLElement, choice: Picker) {
    const { project, state } = this.editor
    this.chooser = { host: reply, choice, revision: state.revision }
    trackPicker(
      project,
      choice,
      reply,
      (edits) => {
        if (
          !this.chooser ||
          this.pending ||
          this.chooser.revision !== this.editor.state.revision ||
          this.editor.locked
        )
          return
        this.dismiss('Preparing preview…')
        void this.run(reply, () => this.propose(edits, 'Track edit', reply))
      },
      () => this.dismiss('Selection cancelled.'),
    )
  }
  private context() {
    const { project, tick, track, clip, selectedTracks } = this.editor
    return {
      project,
      tick,
      track: track.id,
      tracks: selectedTracks,
      clip: clip?.id,
      notes: this.editor.selectedNotes(),
    }
  }
  private async propose(
    edits: PublicEdit[],
    text: string,
    reply: HTMLElement,
    replace?: { id: string; base: Project },
  ) {
    const editor = this.editor
    const base = replace?.base ?? editor.project
    const summary = editSummary(base, edits, text)
    const request = editor.request(edits)
    if (!replace && edits.some((a) => a.op === 'mergeTracks' && a.mode === 'audio'))
      reply.textContent = 'Rendering the selected tracks…'
    await editor.api.propose(request, summary.title, replace?.id)
    const preview = editor.state.preview
    if (!preview) return
    const selected = editor.clip
    const noteEdit = edits.some((a) =>
      [
        'editNote',
        'deleteNotes',
        'addNotes',
        'transpose',
        'quantize',
        'velocity',
        'velocityRamp',
        'shiftNotes',
        'groove',
        'tone',
      ].includes(a.op),
    )
    if (noteEdit) editor.focus({ clip: summary.clip ?? selected?.id, panel: 'notes' })
    else if (edits.some((a) => a.op === 'effect' || a.op === 'setEffect' || a.op === 'removeEffect'))
      editor.focus({ panel: 'effects' })
    if (selected && edits.some((a) => a.op === 'generate')) {
      const bar = Math.floor(selected.tick / BAR) + 1
      editor.focus({ track: editor.track.id, clip: selected.id, bars: [bar, bar + 7] })
    }
    reply.classList.add('proposal')
    const lines =
      preview.summary.slice(0, 4).join('\n') +
      (preview.summary.length > 4 ? '\n… and ' + (preview.summary.length - 4) + ' more changes' : '')
    reply.textContent = summary.detail ?? lines
    if (summary.detail) {
      const heading = document.createElement('strong')
      heading.textContent = summary.title
      reply.prepend(heading)
    }
    variationControls(reply, edits, async (updated) => {
      if (editor.state.preview?.id !== preview.id || this.pending) return
      const progress = this.say('Updating preview…')
      await this.run(progress, async () => {
        await this.propose(updated, text, reply, { id: preview.id, base })
        progress.remove()
      })
    })
    this.live = {
      id: preview.id,
      host: reply,
      tick: summary.tick ?? selected?.tick ?? editor.tick,
      revision: request.baseRevision,
    }
  }
  private async run(reply: HTMLElement, task: () => Promise<void>) {
    this.pending = button('submit').disabled = true
    try {
      await task()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply.textContent = message.replace(/^Error invoking remote method .+?: (?:Error: )?/, '').slice(0, 320)
      const before = reply.previousElementSibling
      const draft = before?.classList.contains('user') ? before.textContent?.trim() : undefined
      if (draft && !draft.startsWith('[') && !this.editor.state.preview) {
        const retry = document.createElement('button')
        retry.className = 'outline retry-command'
        retry.textContent = this.engine.local ? 'Try with an agent' : 'Edit or change mode'
        retry.onclick = () => this.engine.settings(draft)
        reply.append(retry)
      }
      if (message.includes('couldn’t match')) {
        const examples = document.createElement('button')
        examples.className = 'outline'
        examples.textContent = 'Show commands'
        examples.onclick = () => this.help()
        reply.append(examples)
      }
    } finally {
      this.pending = button('submit').disabled = false
      $('messages').scrollTop = $('messages').scrollHeight
    }
  }
  private help() {
    const el = this.say('Choose a command to edit it before sending.')
    const list = document.createElement('div')
    list.className = 'help-grid'
    for (const text of [
      'Merge tracks',
      'Remove track',
      'Select tracks 1 and 2',
      'Show Bass notes',
      'Zoom to bars 1–4',
      'Make it funkier',
      'Duplicate track',
      'Drums and Bass louder',
      'Mute track 2',
      'Pan Lead 30% right',
      'Make Bass warmer',
      'Add 4 bars of funky drums',
      'Velocity 96',
      'Move clip to bar 5',
      'Analyze mix levels',
      'Undo',
    ]) {
      const btn = document.createElement('button')
      btn.textContent = text
      btn.onclick = () => {
        this.prompt.value = text
        this.prompt.focus()
        this.prompt.select()
        this.next = undefined
        this.updateReview()
      }
      list.append(btn)
    }
    el.append(list)
    $('messages').scrollTop = $('messages').scrollHeight
  }
  private async ask(raw: string, forcePicker = false) {
    const text = raw.trim()
    if (!text || this.pending) return
    const s = normalize(text).replace(/^\//, '')
    const { api, state } = this.editor
    const review = /^(?:apply|accept|commit|적용|확정|승인)$/.test(s)
      ? 'commit'
      : /^(?:discard|cancel|취소|버려|폐기)$/.test(s)
        ? 'cancel'
        : /^(?:compare|a\/b|비교)$/.test(s)
          ? 'toggle'
          : undefined
    const analysis =
      /^(?:analy[sz]e?(?: the)?(?: mix)?(?: levels?)?|mix levels?|levels?|peak|rms|믹스\s*(?:레벨\s*)?분석|분석|레벨)$/.test(
        s,
      )
    const play = /^(?:play|listen|재생|들려|pause|stop|멈춰|정지)$/.test(s)
    const help = /^(?:help|examples|commands|도움말|명령어|예시)$/.test(s)
    if (state.preview && !review && !analysis && !play && !help) {
      this.next = text
      this.prompt.value = text
      this.updateReview()
      return
    }
    this.previous = text
    if (this.prompt.value.trim() === text) this.prompt.value = ''
    this.say(text, true)
    if (help) return this.help()
    const reply = this.say('Working…')
    await this.run(reply, async () => {
      if (review) {
        if (this.chooser && review === 'cancel') {
          this.dismiss('Selection cancelled.')
          reply.remove()
          return
        }
        if (!state.preview) throw new Error('There is no open preview.')
        await this.review(review)
        reply.textContent =
          review === 'commit'
            ? 'Changes applied.'
            : review === 'cancel'
              ? 'Preview discarded.'
              : state.preview.audition
                ? 'A · Original'
                : 'B · Preview'
        return
      }
      if (analysis) {
        const result = await api.analyze()
        const db = (n: number) => (n <= -100 ? '−∞' : n.toFixed(1))
        reply.textContent = `Mix · ${result.seconds.toFixed(1)} s\nPeak     ${db(result.peakDbFS)} dBFS\nRMS      ${db(result.rmsDbFS)} dBFS\n${result.clippedSamples.toLocaleString('en-US')} clipped samples`
        reply.classList.add('stats')
        return
      }
      if (play) {
        const pause = /^(?:pause|stop|멈춰|정지)$/.test(s)
        if (!pause && this.live) await this.editor.seek(this.live.tick)
        await api.transport(pause ? 'pause' : 'play')
        reply.textContent = pause ? 'Playback paused.' : 'Playing.'
        return
      }
      if (this.editor.locked) throw new Error('Finish recording or resolve the open preview first.')
      if (/^(?:undo|redo|되돌려|실행\s*취소|다시\s*실행)$/.test(s)) {
        const redo = /^(?:redo|다시\s*실행)$/.test(s)
        await api.history(redo ? 'redo' : 'undo')
        reply.textContent = redo ? 'Restored the last change.' : 'Undid the last change.'
        return
      }
      const ctx = this.context()
      const active = this.chooser
      if (active && !forcePicker) {
        // Follow-up names or numbers can answer the picker without using a mouse.
        let ids: string[] = []
        try {
          ids = trackOnly(targets(s, ctx), ctx).map((t) => t.id)
        } catch {}
        if (ids.length) {
          const { op, tracks, mode } = active.choice
          const picked = op === 'mergeTracks' && ids.length === 1 ? [...new Set([...tracks, ...ids])] : ids
          this.dismiss('Tracks selected.')
          if (op === 'mergeTracks' && picked.length < 2)
            return this.pick(reply, { ...active.choice, tracks: picked })
          return this.propose(
            op === 'mergeTracks' ? [{ op, mode, tracks: picked }] : picked.map((track) => ({ op, track })),
            text,
            reply,
          )
        }
      }
      this.dismiss('Selection closed.')
      if (forcePicker)
        return this.pick(reply, {
          kind: 'pick',
          op: 'mergeTracks',
          tracks: ctx.tracks,
          message: 'Choose at least two tracks to merge.',
        })
      if (!this.engine.local && !text.startsWith('[')) {
        const result = await this.engine.plan(text, reply)
        if (!result.actions.length) {
          reply.textContent = result.message
          return
        }
        await this.propose(result.actions, text, reply)
        return
      }
      const view = navigate(text, ctx)
      if (view) {
        this.editor.focus(view)
        reply.textContent = view.message
        return
      }
      const plan = planCommand(text, ctx)
      if (plan.kind === 'pick') return this.pick(reply, plan)
      await this.propose(plan.edits, text, reply)
    })
  }
}
