import { readFile, unlink } from 'node:fs/promises'
import { selectionSchema, validSelection } from '../selection'
import { identifier, channels, frameAt, duration, RATE, tickAt } from '../../../../packages/model/project'
import { locate } from '../../../../packages/model/edit'
import { devices } from '../../../../packages/model/devices'
import type { ToolRequest, ToolResult } from '../../../../packages/mcp/tools'
import type { Session } from '../../../../packages/session/session'
import type { EditorSelection, View } from '../../../../packages/protocol'
import type { AudioHost } from '../native/audio'
import type { Catalog } from '../catalog'

const text = (data: unknown) => ({ text: JSON.stringify(data) })

/** The local user grants writes and audio sharing independently for the current song. */
export class Operations {
  audioSharing = false
  allowEdits = false
  constructor(
    private session: Session,
    private audio: AudioHost,
    private stems: Catalog,
    private focus: (v: View) => void,
  ) {}
  private selection?: EditorSelection
  setSelection(input: unknown) {
    const value = selectionSchema.parse(input)
    if (validSelection(value, this.session.state())) this.selection = value
  }
  reset() {
    this.selection = undefined
    this.audioSharing = false
    this.allowEdits = false
  }
  private requireEditing() {
    if (!this.allowEdits)
      throw new Error('Use Apply in the desktop editor, or enable agent edits for this project.')
  }
  async run(r: ToolRequest): Promise<ToolResult> {
    const session = this.session,
      p = session.current
    if (this.audio.recording && !['project_inspect', 'stems_search', 'view_focus'].includes(r.tool))
      throw new Error('Recording in progress')
    switch (r.tool) {
      case 'project_inspect': {
        const { clip, offset = 0 } = r.args
        const selection = this.selection
        const valid = selection && validSelection(selection, session.state())
        const common = {
          projectId: p.id,
          revision: session.state().revision,
          name: p.name,
          bpm: p.bpm,
          ppq: 960,
          playheadTick: tickAt(this.audio.meter.frame, p.bpm),
          playing: this.audio.meter.playing,
          selection: valid
            ? {
                track: selection.track,
                tracks: selection.tracks,
                clip: selection.clip,
                notes: selection.notes,
                noteCount: selection.noteCount,
              }
            : undefined,
          durationFrames: duration(p),
          rate: RATE,
          preview: session.pending?.id,
          allowEdits: this.allowEdits,
          audioSharing: this.audioSharing,
          warnings: this.audio.warnings,
        }
        if (clip) {
          const { clip: c, track } = locate(p, clip)
          if (c.type !== 'pattern')
            return text({ ...common, track: track.id, clip: c.id, type: 'audio', frames: c.lengthFrames })
          return text({
            ...common,
            track: track.id,
            clip: c.id,
            instrument: c.instrument,
            mood: c.mood,
            toneAmount: c.toneAmount ?? 50,
            generation: c.feel,
            tick: c.tick,
            lengthTicks: c.lengthTicks,
            notes: c.notes.slice(offset, offset + 128),
            total: c.notes.length,
          })
        }
        const clips = p.tracks.flatMap((t) =>
          t.clips.map((c) => ({
            track: t.id,
            id: c.id,
            type: c.type,
            title: c.label,
            tick: c.tick,
            ...(c.type === 'pattern'
              ? {
                  lengthTicks: c.lengthTicks,
                  notes: c.notes.length,
                  instrument: c.instrument,
                  mood: c.mood,
                  toneAmount: c.toneAmount ?? 50,
                }
              : { frames: c.lengthFrames }),
          })),
        )
        return text({
          ...common,
          channels: channels(p).map((t, index) => ({
            number: index < p.tracks.length ? index + 1 : undefined,
            id: t.id,
            name: t.name,
            kind: t.kind,
            db: t.db,
            pan: t.pan,
            mute: t.mute,
            solo: t.solo,
            out: t.out,
            effects: t.fx.map((f) => ({
              id: f.id,
              enabled: f.enabled,
              type: f.type,
              name: f.type === 'vst3' ? f.plugin.name : devices[f.type].name,
              params:
                f.type === 'vst3' ? Object.fromEntries(Object.entries(f.params).slice(0, 64)) : f.params,
            })),
          })),
          clips: clips.slice(offset, offset + 96),
          totalClips: clips.length,
          builtins: devices,
        })
      }
      case 'edit_preview': {
        const { title, view, ...request } = r.args
        const { revision, preview, focus, duplicate } = await session.edit(request, title)
        if (!duplicate && view)
          this.focus({ ...view, track: view.track ?? focus.track, clip: view.clip ?? focus.clip })
        return text({ previewId: preview, revision, focus, duplicate, requiresApproval: !this.allowEdits })
      }
      case 'edit_commit':
      case 'edit_cancel': {
        if (r.tool === 'edit_commit') this.requireEditing()
        await session.review(
          identifier.parse(r.args.previewId),
          r.tool === 'edit_commit' ? 'commit' : 'cancel',
        )
        return text({ revision: session.state().revision })
      }
      case 'edit_undo': {
        this.requireEditing()
        if (p.id !== r.args.projectId) throw new Error('Wrong project')
        await session.history('undo', r.args.baseRevision)
        return text({ revision: session.state().revision })
      }
      case 'view_focus': {
        if (
          r.args.tracks &&
          (new Set(r.args.tracks).size !== r.args.tracks.length ||
            r.args.tracks.some((id) => !p.tracks.some((t) => t.id === id)))
        )
          throw new Error('Select unique track IDs.')
        if (r.args.track && !channels(p).some((t) => t.id === r.args.track))
          throw new Error('Channel not found')
        if (r.args.clip) locate(p, r.args.clip)
        if (r.args.bars && r.args.bars[1] < r.args.bars[0]) throw new Error('Invalid range')
        this.focus(r.args)
        return text({ ok: true })
      }
      case 'audio_analyze':
      case 'audio_preview': {
        const send = r.tool === 'audio_preview'
        if (send && !this.audioSharing)
          throw new Error('Audio sharing is off. Use audio_analyze for numeric results.')
        const from = frameAt(r.args.fromTick ?? 0, p.bpm),
          end = r.args.toTick === undefined ? duration(p) : frameAt(r.args.toTick, p.bpm)
        const to = Math.min(send ? from + 10 * RATE : end, end, duration(p))
        if (from >= to) throw new Error('Empty render range')
        const dest = send ? this.audio.files.temp() : undefined
        try {
          const analysis = await this.audio.render(p, { track: r.args.track, from, to, dest })
          if (dest && (!this.audioSharing || this.session.current !== p))
            throw new Error('Access or project changed')
          return {
            ...text({ ...analysis, from, to }),
            audio: dest ? (await readFile(dest)).toString('base64') : undefined,
          }
        } finally {
          if (dest) await unlink(dest).catch(() => {})
        }
      }
      case 'stems_search': {
        const query = (r.args.query || '').toLowerCase()
        return text(
          this.stems
            .list()
            .filter((row) => JSON.stringify(row).toLowerCase().includes(query))
            .slice(0, 32),
        )
      }
      case 'stems_place': {
        const { assetId, tick, ...version } = r.args
        const stem = this.stems.get(assetId)
        const result = await session.edit(
          { ...version, actions: [{ op: 'importAudio', tick, ...stem }] },
          stem.name,
        )
        return text({ previewId: result.preview, focus: result.focus })
      }
    }
  }
}
