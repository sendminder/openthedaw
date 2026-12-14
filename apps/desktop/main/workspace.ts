import { existsSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { z } from 'zod'
import { demo } from '../../../packages/model/demo'
import { edits, type Edit } from '../../../packages/model/commands'
import {
  db,
  findChannel,
  fresh,
  hash,
  identifier,
  label,
  instruments,
  moods,
  toneAmount,
  pitch,
  velocity,
  pluginRef,
  RATE,
  tick,
  duration,
  type Project,
} from '../../../packages/model/project'
import { Session } from '../../../packages/session/session'
import type { DesktopState, RequestHandlers, SessionState, View } from '../../../packages/protocol'
import { editRequest } from '../../../packages/mcp/tools'
import { Planner } from './planner'
import { Operations } from './mcp/operations'
import { AudioHost } from './native/audio'
import { atomically } from './storage/files'
import { Projects } from './storage/project'
import { exportStems } from './storage/stems'
import { Catalog } from './catalog'
import type { Dialogs } from './dialogs'

export type EditorOperations = Omit<RequestHandlers, 'shellStart'>
export interface Events {
  notify(text: string): void
  state(state: DesktopState): void
  focus(view: View): void
}
const operation = z.enum(['new', 'demo', 'save', 'saveAs', 'open', 'recover'])
const exportOptions = z.strictObject({
  format: z.enum(['wav', 'midi', 'stems']),
  track: identifier.optional(),
  credit: label.optional(),
  license: label.optional(),
  tail: z.number().min(0).max(10).optional(),
})
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Operation failed')

export class Workspace {
  readonly session: Session
  readonly operations: Operations
  readonly planner: Planner
  readonly storage: Projects
  private catalog: Catalog
  private location?: string
  private previous?: Project
  private recovering = false
  private booting = true
  private changing = false
  private epoch = 0
  constructor(
    private audio: AudioHost,
    private dialogs: Dialogs,
    private events: Events,
    private onReplace: () => void,
  ) {
    this.storage = new Projects(audio)
    this.catalog = new Catalog(audio)
    this.session = new Session(demo(), {
      activate: (p) => audio.activate(p),
      renderMerge: (p, tracks) => audio.renderMerge(p, tracks),
      changed: (s) => this.changed(s),
      report: (e) => events.notify(errorText(e)),
    })
    this.planner = new Planner(this.session, audio)
    this.operations = new Operations(this.session, audio, this.catalog, (v) => events.focus(v))
  }
  async start() {
    await this.audio.start()
    if (existsSync(this.storage.recovery)) {
      const recover = await this.dialogs.confirm(
        'Restore your last session?',
        'There are unsaved edits in your recovery file.',
        'Restore',
      )
      if (recover) {
        try {
          await this.session.replace(await this.storage.loadRecovery(), true)
        } catch (e) {
          this.events.notify('Recovery failed · ' + errorText(e))
        }
      }
    }
    await this.audio.activate(this.session.current)
    this.previous = this.session.confirmed
    this.booting = false
    this.emit()
  }
  async reconnect() {
    if (this.recovering || this.booting) return
    this.recovering = true
    this.emit()
    try {
      await this.audio.start()
      await this.audio.activate(this.session.current)
      this.events.notify('The audio engine restarted. Active VST3 effects are bypassed.')
    } catch (e) {
      this.events.notify(errorText(e))
    } finally {
      this.recovering = false
      this.emit()
    }
  }
  private changed(state: SessionState) {
    if (!this.booting && !this.changing && this.previous !== this.session.confirmed) {
      this.previous = this.session.confirmed
      this.storage
        .recover(state.dirty ? this.previous : undefined)
        .catch((e) => this.events.notify(errorText(e)))
    }
    if (!this.changing && !this.booting) this.emit()
  }
  state(): DesktopState {
    return {
      ...this.session.state(),
      location: this.location ? basename(this.location) : undefined,
      waves: this.audio.waves,
      plugins: this.audio.plugins.list(),
      warnings: this.audio.warnings,
      device: this.audio.device,
      recovering: this.recovering,
      audioSharing: this.operations.audioSharing,
      allowEdits: this.operations.allowEdits,
    }
  }
  emit() {
    this.events.state(this.state())
  }
  private async readyToLeave() {
    if (this.audio.recording) throw new Error('Stop recording first.')
    if (this.session.pending) throw new Error('Apply or discard the preview first.')
    if (!this.session.dirty) return true
    const choice = await this.dialogs.unsaved(this.session.confirmed.name)
    if (choice === 'save') return this.manage('save')
    return choice === 'discard'
  }
  private async switchTo(project: Project, location?: string, unsaved = false) {
    this.changing = true
    try {
      await this.audio.transport('home')
      await this.session.replace(project, unsaved)
      this.epoch++
      this.planner.cancel()
      this.operations.reset()
      this.onReplace()
      this.location = location
      this.previous = this.session.confirmed
      await this.storage.recover(unsaved ? project : undefined)
    } finally {
      this.changing = false
      this.emit()
    }
  }
  private async open(input: string) {
    const opened = await this.storage.open(input)
    if (!(await this.readyToLeave())) return false
    await this.switchTo(opened.project, opened.location, !opened.location)
    return true
  }
  private async manage(request: string): Promise<boolean> {
    const action = operation.parse(request)
    if (this.audio.recording) throw new Error('Stop recording first.')
    if (action === 'save' || action === 'saveAs') {
      const dest =
        action === 'save' && this.location
          ? this.location
          : await this.dialogs.save(this.session.confirmed.name, 'otdproject')
      if (!dest) return false
      await this.session.save((p) => this.storage.save(dest, p))
      this.location = dest
      if (!this.session.dirty) await this.storage.recover()
      this.emit()
      return true
    }
    if (action === 'open') {
      const [path] = await this.dialogs.select('project')
      return path ? this.open(path) : false
    }
    if (!(await this.readyToLeave())) return false
    const next =
      action === 'recover' ? await this.storage.loadRecovery() : action === 'new' ? fresh() : demo()
    await this.switchTo(next, undefined, action === 'recover')
    return true
  }
  private async loadFiles(at: number, dropped?: string[]) {
    const start = tick.parse(at)
    const paths = dropped
      ? z.array(z.string().min(1)).max(64).parse(dropped)
      : await this.dialogs.select('media')
    if (!paths.length) return
    if (paths.length === 1 && ['.json', '.otd', '.otdproject'].includes(extname(paths[0]).toLowerCase())) {
      await this.open(paths[0])
      return
    }
    const request = this.session.request([])
    const changes: Edit[] = []
    for (const file of paths) changes.push(...(await this.audio.import(file, start)))
    await this.session.edit({ ...request, actions: edits.parse(changes) })
  }
  private async record() {
    if (this.session.pending) throw new Error('Apply or discard the preview first.')
    if (this.audio.recording) {
      const take = await this.audio.finishRecording(this.session.confirmed.bpm)
      if (take.dropouts) this.events.notify('Recording dropouts · ' + take.dropouts)
      const request = this.session.request([
        {
          op: 'importAudio',
          name: 'Take ' + (this.session.current.tracks.length + 1),
          asset: take.asset,
          tick: take.tick,
        },
      ])
      await this.session.edit(request)
    } else {
      if (!(await this.dialogs.microphone())) throw new Error('Allow microphone access in System Settings.')
      await this.audio.startRecording()
    }
    this.emit()
  }
  async canQuit() {
    if (this.audio.recording) {
      if (
        !(await this.dialogs.confirm(
          'Stop recording?',
          'This adds your take to a new track.',
          'Stop recording',
        ))
      )
        return false
      await this.record()
    }
    if (this.session.pending) {
      if (
        !(await this.dialogs.confirm(
          'Discard this preview?',
          'The proposed edits have not been applied.',
          'Discard preview',
        ))
      )
        return false
      if (this.session.pending) await this.session.review(this.session.pending.id, 'cancel')
    }
    if (!this.session.dirty) return true
    if (!(await this.readyToLeave())) return false
    await this.storage.recover()
    return true
  }
  handlers(): EditorOperations {
    return {
      state: async () => this.state(),
      plan: (input) => this.planner.plan(input),
      cancelPlan: async (id) => this.planner.cancel(identifier.parse(id)),
      setSelection: async (data) => this.operations.setSelection(data),
      previewGain: async (projectId, revision, track, value) => {
        if (
          this.session.pending ||
          this.session.confirmed.id !== projectId ||
          this.session.state().revision !== revision
        )
          return
        await this.audio.previewGain(this.session.confirmed, identifier.parse(track), db.parse(value))
      },
      edit: async (request) => {
        await this.session.edit(editRequest.parse(request))
      },
      propose: async (request, title, replacePreview) => {
        await this.session.edit(
          editRequest.parse(request),
          label.parse(title),
          identifier.optional().parse(replacePreview),
        )
      },
      review: (key, decision) =>
        this.session.review(identifier.parse(key), z.enum(['commit', 'cancel', 'toggle']).parse(decision)),
      history: (dir) => this.session.history(z.enum(['undo', 'redo']).parse(dir)),
      transport: async (action, frame, end) => {
        await this.audio.transport(
          z.enum(['play', 'pause', 'home', 'seek', 'loop', 'cycle', 'click']).parse(action),
          z.int().min(0).max(86400000).default(0).parse(frame),
          z.int().min(0).max(86400000).default(0).parse(end),
        )
      },
      project: (action) => this.manage(action),
      importFiles: (at, files) => this.loadFiles(at, files),
      export: async (opts) => {
        if (this.session.pending) throw new Error('Apply or discard the preview first.')
        const p = this.session.confirmed
        const { format, track, tail, credit, license } = exportOptions.parse(opts)
        if (format === 'stems') {
          const target = await this.dialogs.save(p.name, 'otdstems')
          if (!target) return false
          await exportStems(this.audio, p, target, {
            credit: credit ?? p.name,
            license: license ?? 'Contact creator',
            tail: tail || 0,
          })
          return true
        }
        const name = p.name + (track ? ' - ' + findChannel(p, track).name : '')
        const target = await this.dialogs.save(name, format === 'wav' ? 'wav' : 'mid')
        if (!target) return false
        await atomically(target, async (dest) => {
          if (format === 'midi') await this.audio.midi(p, dest, track)
          else {
            const stats = await this.audio.render(p, {
              track,
              dest,
              to: duration(p) + Math.round((tail || 0) * RATE),
            })
            if (stats.clippedSamples) this.events.notify('Clipped · ' + stats.clippedSamples + ' samples')
          }
        })
        return true
      },
      analyze: (track) =>
        this.audio.render(this.session.current, { track: identifier.optional().parse(track) }),
      record: () => this.record(),
      audition: (instrument, mood, key, level, amount) =>
        this.audio.audition(
          z.enum(instruments).parse(instrument),
          z.enum(moods).parse(mood),
          pitch.parse(key),
          velocity.parse(level),
          toneAmount.optional().parse(amount),
        ),
      device: async (output, input, buffer) => {
        const error = await this.audio.configure(
          z.string().max(256).parse(output),
          z.string().max(256).parse(input),
          z.int().min(128).max(1024).parse(buffer),
        )
        this.emit()
        if (error) throw new Error(error)
      },
      registerPlugin: async () => {
        const [path] = await this.dialogs.select('plugin')
        if (
          !path ||
          !(await this.dialogs.confirm(
            'Trust and register this VST3?',
            basename(path) + ' will run native code on this computer.',
            'Register',
          ))
        )
          return
        await this.audio.plugins.register(path)
        await this.audio.activate(this.session.current)
        this.emit()
      },
      insertPlugin: async (key, track) => {
        const entry = this.audio.plugins.get(hash.parse(key))
        if (!entry) throw new Error('Plugin unavailable')
        const { key: pluginKey, name, version, vendor, controls } = entry
        const plugin = pluginRef.parse({ key: pluginKey, name, version, vendor })
        const params = Object.fromEntries(controls.map((c) => [c.id, c.value]))
        await this.session.edit(this.session.request([{ op: 'insertVst', track, plugin, params }]))
      },
      catalog: async (url) => this.catalog.load(z.string().max(4096).parse(url)),
      download: async (assetId, at) => {
        const request = this.session.request([])
        const stem = await this.catalog.download(identifier.parse(assetId))
        await this.session.edit({
          ...request,
          actions: [{ op: 'importAudio', tick: tick.parse(at), ...stem }],
        })
      },
      consent: async (scope, enable) => {
        const epoch = this.epoch
        const audio = z.enum(['audio', 'edit']).parse(scope) === 'audio'
        if (
          z.boolean().parse(enable) &&
          !(await this.dialogs.confirm(
            audio ? 'Allow WAV sharing over MCP?' : 'Allow direct edits over MCP?',
            audio
              ? 'Connected tools can receive up to 10 seconds of audio per request and may send it to an external AI service.'
              : 'Connected tools can apply proposals and undo the last edit in this project.',
            'Allow for this project',
          ))
        )
          return
        if (epoch !== this.epoch) return
        if (audio) this.operations.audioSharing = enable
        else this.operations.allowEdits = enable
        this.emit()
      },
    }
  }
}
