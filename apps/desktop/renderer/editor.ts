import { channels, frameAt, id, tickAt, type Clip } from '../../../packages/model/project'
import type { PublicEdit } from '../../../packages/model/commands'
import type { DesktopState, Studio, View, Meter } from '../../../packages/protocol'
import { report, toast } from './ui'

declare global {
  interface Window {
    studio: Studio
  }
}

/** Selection, zoom and transport cursor are view state, never part of the song. */
export class Editor {
  selected: string
  private additional: string[] = []
  private previewFocus?: {
    track: string
    clip?: string
    panel: 'notes' | 'effects'
    additional: string[]
    collapsed: boolean
    zoom: number
  }
  selectedNotes: () => string[] = () => []
  clipId?: string
  noteId?: string
  panel: 'notes' | 'effects' = 'effects'
  collapsed = false
  zoom = 1
  cut = false
  snap = true
  meter: Meter = {
    frame: 0,
    playing: false,
    recording: false,
    loop: false,
    cycleStart: 0,
    cycleEnd: 0,
    click: false,
    clickPeak: 0,
    inputPeak: 0,
    peak: 0,
    dropouts: 0,
  }
  private listeners = new Set<() => void>()
  private views = new Set<(v: View) => void>()
  private ticks = new Set<(m: Meter) => void>()
  constructor(
    readonly api: Studio,
    public state: DesktopState,
  ) {
    this.selected = state.project.tracks[0]?.id ?? 'master'
    api.onState((next) => this.accept(next))
    api.onMeter((m) => {
      this.meter = m
      this.ticks.forEach((fn) => fn(m))
    })
    api.onNotice(toast)
    api.onView((v) => this.focus(v))
  }
  get project() {
    return this.state.project
  }
  get selectedTracks() {
    return [this.selected, ...this.additional].filter((key) => this.project.tracks.some((t) => t.id === key))
  }
  selectTrack(key: string, range: boolean, extend: boolean) {
    const list = this.project.tracks.map((t) => t.id)
    const first = list.indexOf(this.selected)
    if ((!range && !extend) || first < 0) return this.focus({ track: key })
    if (range) {
      const last = list.indexOf(key)
      this.additional = list
        .slice(Math.min(first, last), Math.max(first, last) + 1)
        .filter((id) => id !== this.selected)
    } else if (key === this.selected) {
      if (this.additional.length) this.selected = this.additional.shift()!
    } else {
      this.additional = this.additional.includes(key)
        ? this.additional.filter((id) => id !== key)
        : [...this.additional, key]
    }
    this.clipId = undefined
    this.noteId = undefined
    if (this.panel === 'notes') this.clipId = this.track.clips.find((c) => c.type === 'pattern')?.id
    if (!this.clipId) this.panel = 'effects'
    this.render()
  }
  get track() {
    return channels(this.project).find((t) => t.id === this.selected) || this.project.master
  }
  get clip(): Clip | undefined {
    return this.track.clips.find((c) => c.id === this.clipId)
  }
  get tick() {
    return tickAt(this.meter.frame, this.project.bpm)
  }
  get locked() {
    return this.meter.recording || this.state.recovering || Boolean(this.state.preview)
  }
  onRender(fn: () => void) {
    this.listeners.add(fn)
  }
  onView(fn: (v: View) => void) {
    this.views.add(fn)
  }
  onMeter(fn: (m: Meter) => void) {
    this.ticks.add(fn)
  }
  private sendingSelection = false
  private lastSelection = ''
  selection() {
    const notes = this.selectedNotes()
    return {
      projectId: this.project.id,
      revision: this.state.revision,
      preview: this.state.preview?.id,
      track: this.selected,
      tracks: this.selectedTracks,
      clip: this.clip?.id,
      notes: notes.slice(0, 256),
      noteCount: notes.length,
    }
  }
  selectionChanged() {
    if (this.sendingSelection) return
    this.sendingSelection = true
    requestAnimationFrame(() => {
      this.sendingSelection = false
      const value = this.selection()
      const key = JSON.stringify(value)
      if (this.lastSelection === key) return
      this.lastSelection = key
      void this.api.setSelection(value).catch(report)
    })
  }
  render() {
    this.listeners.forEach((fn) => fn())
    this.selectionChanged()
  }
  private accept(next: DesktopState) {
    const changed = this.project.id !== next.project.id
    const isEdit =
      next.revision !== this.state.revision ||
      next.preview?.id !== this.state.preview?.id ||
      next.preview?.audition !== this.state.preview?.audition
    const previous = this.state
    const opening = next.preview && !previous.preview
    if (opening) {
      this.previewFocus = {
        track: this.selected,
        clip: this.clipId,
        panel: this.panel,
        additional: this.additional.slice(),
        collapsed: this.collapsed,
        zoom: this.zoom,
      }
    }
    const original =
      previous.preview &&
      !changed &&
      next.revision === previous.revision &&
      !next.preview?.audition &&
      this.previewFocus
    this.state = next
    if (changed) {
      this.additional = []
      this.clipId = undefined
      this.noteId = undefined
      this.panel = 'effects'
      this.zoom = 1
    }
    const focus = next.focus
    if (original && isEdit) {
      this.selected = original.track
      this.clipId = original.clip
      this.panel = original.panel
      this.additional = original.additional
      this.collapsed = original.collapsed
      this.zoom = original.zoom
      this.noteId = undefined
    } else if (isEdit && focus.track) {
      this.selected = focus.track
      this.additional = []
      if (focus.clip) {
        this.clipId = focus.clip
        this.noteId = focus.note
      }
    }
    if (!next.preview) this.previewFocus = undefined
    this.additional = this.additional.filter((key) => this.project.tracks.some((t) => t.id === key))
    if (!channels(this.project).some((t) => t.id === this.selected))
      this.selected = this.project.tracks[0]?.id ?? 'master'
    if (!this.clip) {
      this.clipId = undefined
      this.noteId = undefined
    }
    if (this.panel === 'notes' && !this.clip?.type)
      this.clipId = this.track.clips.find((c) => c.type === 'pattern')?.id
    if (this.clip?.type !== 'pattern') this.panel = 'effects'
    this.render()
    if (isEdit && focus.track) this.views.forEach((fn) => fn({ track: this.selected, clip: this.clipId }))
  }
  focus(v: View) {
    if (v.track || v.clip || v.tracks) this.additional = []
    if (v.track) this.selected = v.track
    if (v.clip) {
      const owner = this.project.tracks.find((t) => t.clips.some((c) => c.id === v.clip))
      if (owner) {
        this.selected = owner.id
        this.clipId = v.clip
      }
    }
    if (v.tracks?.length) {
      this.selected = v.tracks[0]
      this.additional = v.tracks.slice(1)
    }
    if (!v.clip && (v.track || v.tracks)) this.clipId = undefined
    if (v.panel === 'notes' || v.panel === 'effects') {
      this.panel = v.panel
      this.collapsed = false
    }
    this.noteId = undefined
    if (this.panel === 'notes' && !this.clip)
      this.clipId = this.track.clips.find((c) => c.type === 'pattern')?.id
    if (this.clip?.type !== 'pattern') this.panel = 'effects'
    this.render()
    this.views.forEach((fn) => fn(v))
  }
  request(actions: PublicEdit[]) {
    return { projectId: this.project.id, baseRevision: this.state.revision, requestId: id(), actions }
  }
  async edit(...actions: PublicEdit[]) {
    if (this.locked) {
      toast('Finish recording or resolve the preview first.')
      this.render()
      return false
    }
    try {
      await this.api.edit(this.request(actions))
      return true
    } catch (e) {
      this.render()
      report(e)
      return false
    }
  }
  seek(tick: number) {
    return this.api.transport('seek', frameAt(Math.max(0, tick), this.project.bpm))
  }
}
