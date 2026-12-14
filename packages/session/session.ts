import { describe } from '../model/describe'
import { apply, type Changed } from '../model/edit'
import { edits, type Edit } from '../model/commands'
import { mergeSources } from '../model/tracks'
import { id, validateProject, type Project, type Asset } from '../model/project'
import type { EditRequest, Focus, Proposal, SessionState } from '../protocol'

/** One writer owns a project. IO is supplied by the application, never imported here. */
export interface SessionPort {
  activate(p: Project): Promise<void>
  renderMerge?(p: Project, tracks: string[]): Promise<{ asset: Asset; tick: number }>
  changed(state: SessionState): void
  report(error: unknown): void
}
type Branch = { change: Changed; info: Proposal }
type Receipt = { key: string; revision: number; preview?: string; focus: Focus }
const HISTORY = 60
const PREVIEW_MS = 5 * 60 * 1000

export class Session {
  private base: Project
  private saved: Project
  private back: Project[] = []
  private forward: Project[] = []
  private focus: Focus = {}
  private revision = 0
  private branch?: Branch
  private expiry?: ReturnType<typeof setTimeout>
  private queue: Promise<void> = Promise.resolve()
  private receipts = new Map<string, Receipt>()

  constructor(
    project: Project,
    private port: SessionPort,
  ) {
    this.saved = this.base = validateProject(project)
  }
  get current() {
    return this.branch?.info.audition ? this.branch.change.project : this.base
  }
  get confirmed() {
    return this.base
  }
  get pending() {
    return this.branch?.info
  }
  get dirty() {
    return this.base !== this.saved
  }
  state(): SessionState {
    return {
      project: this.current,
      revision: this.revision,
      focus: this.focus,
      preview: this.pending,
      canUndo: this.back.length > 0,
      canRedo: this.forward.length > 0,
      dirty: this.dirty,
    }
  }
  request(actions: Edit[]): EditRequest<Edit> {
    return { projectId: this.base.id, baseRevision: this.revision, requestId: id(), actions }
  }

  // Both success and failure release the writer. A rejected command never poisons the next edit.
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn)
    this.queue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  private notify(focus: Focus = {}) {
    this.focus = { track: focus.track, clip: focus.clip, note: focus.note }
    try {
      this.port.changed(this.state())
    } catch (e) {
      this.port.report(e)
    }
  }
  private async activate(next: Project) {
    try {
      await this.port.activate(next)
    } catch (e) {
      try {
        await this.port.activate(this.current)
      } catch (restore) {
        this.port.report(restore)
      }
      throw e
    }
  }
  private remember(change: Changed) {
    this.back.push(this.base)
    if (this.back.length > HISTORY) this.back.shift()
    this.forward = []
    this.base = change.project
    ++this.revision
    this.notify(change)
  }
  private clearPreview() {
    clearTimeout(this.expiry)
    this.branch = undefined
  }
  private checkReady() {
    if (this.branch) throw new Error('Apply or discard the preview first.')
  }
  edit(request: EditRequest<Edit>, previewTitle?: string, replacePreview?: string) {
    return this.serial(async () => {
      const { projectId, baseRevision, requestId, actions } = request
      const key = JSON.stringify([projectId, baseRevision, actions, previewTitle, replacePreview])
      const prior = this.receipts.get(requestId)
      if (prior) {
        if (prior.key !== key) throw new Error('Request ID reused with different edits')
        return { ...prior, duplicate: true }
      }
      // Revisions of an audition always use the original song. Keep the current
      // preview available until the replacement has passed validation and loaded.
      if (replacePreview !== undefined) {
        if (
          previewTitle === undefined ||
          this.pending?.id !== replacePreview ||
          Date.now() > this.pending.expiresAt
        )
          throw new Error('Preview expired or already resolved')
      } else this.checkReady()
      if (projectId !== this.base.id || baseRevision !== this.revision)
        throw new Error('Revision conflict. Inspect the project and retry.')
      // Resolve audio only after checking the revision and duplicate receipt,
      // while the writer owns the same immutable inputs the musician inspected.
      let prepared = actions
      if (actions.some((a) => a.op === 'mergeTracks' && a.mode === 'audio')) {
        if (actions.length !== 1) throw new Error('Render an audio merge as a separate edit.')
        const [a] = edits.parse(actions)
        if (a.op !== 'mergeTracks' || !this.port.renderMerge) throw new Error('Audio merge is unavailable.')
        mergeSources(this.base, a.tracks)
        const print = await this.port.renderMerge(this.base, a.tracks)
        prepared = [{ op: 'renderedMerge', tracks: a.tracks, name: a.name, ...print }]
      }
      const change = apply(this.base, prepared)
      const summary = previewTitle === undefined ? undefined : describe(this.base, change.project)
      if (summary?.length === 0) {
        // A change outside the human-readable diff (e.g. replacing note IDs)
        // must not be mistaken for an identical project.
        if (JSON.stringify(this.base) === JSON.stringify(change.project))
          throw new Error('The song already has those settings. No changes were made.')
        summary.push('Updated project data.')
      }
      await this.activate(change.project)
      if (previewTitle !== undefined) {
        const previewId = id()
        this.clearPreview()
        this.branch = {
          change,
          info: {
            id: previewId,
            title: previewTitle,
            expiresAt: Date.now() + PREVIEW_MS,
            audition: true,
            summary: summary!,
          },
        }
        this.expiry = setTimeout(() => {
          if (this.pending?.id === previewId)
            this.review(previewId, 'cancel').catch((e) => this.port.report(e))
        }, PREVIEW_MS)
        this.expiry.unref?.()
        this.notify(change)
      } else this.remember(change)
      const receipt = { key, revision: this.revision, preview: this.pending?.id, focus: this.focus }
      if (this.receipts.size >= 128) this.receipts.delete(this.receipts.keys().next().value!)
      this.receipts.set(requestId, receipt)
      return { ...receipt, duplicate: false }
    })
  }
  review(previewId: string, decision: 'commit' | 'cancel' | 'toggle') {
    return this.serial(async () => {
      const b = this.branch
      if (!b || b.info.id !== previewId) throw new Error('Preview expired or already resolved')
      if (decision === 'commit' && Date.now() > b.info.expiresAt) throw new Error('Preview expired')
      const usePreview = decision === 'toggle' ? !b.info.audition : decision === 'commit'
      if (usePreview !== b.info.audition) await this.activate(usePreview ? b.change.project : this.base)
      if (decision === 'toggle') {
        b.info = { ...b.info, audition: usePreview }
        this.notify(usePreview ? b.change : {})
        return
      }
      this.clearPreview()
      if (decision === 'commit') this.remember(b.change)
      else this.notify()
    })
  }
  history(direction: 'undo' | 'redo', expectedRevision?: number) {
    return this.serial(async () => {
      this.checkReady()
      if (expectedRevision !== undefined && expectedRevision !== this.revision)
        throw new Error('Revision conflict')
      const [from, to] = direction === 'undo' ? [this.back, this.forward] : [this.forward, this.back]
      const next = from.at(-1)
      if (!next) throw new Error('No more changes')
      await this.activate(next)
      to.push(this.base)
      from.pop()
      this.base = next
      ++this.revision
      this.notify()
    })
  }
  replace(input: Project, recovered = false) {
    return this.serial(async () => {
      this.checkReady()
      const next = validateProject(input)
      await this.activate(next)
      this.base = next
      this.saved = recovered ? structuredClone(next) : next
      this.back = []
      this.forward = []
      this.receipts.clear()
      ++this.revision
      this.notify({ track: next.tracks[0]?.id || 'master' })
    })
  }
  save(write: (p: Project) => Promise<void>) {
    return this.serial(async () => {
      this.checkReady()
      await write(this.base)
      this.saved = this.base
      this.notify()
    })
  }
  dispose() {
    clearTimeout(this.expiry)
  }
}
