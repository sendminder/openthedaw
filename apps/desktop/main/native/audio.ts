import { existsSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import {
  channels,
  clipFrames,
  duration,
  frameAt,
  RATE,
  tickAt,
  type Project,
  type Channel,
  type Asset,
  type NewNote,
} from '../../../../packages/model/project'
import { mergeSources } from '../../../../packages/model/tracks'
import { edits, type Edit } from '../../../../packages/model/commands'
import type { Analysis, Device, Meter } from '../../../../packages/protocol'
import { Assets, digest, requireFile } from '../storage/files'
import { PluginRegistry } from './plugins'
import { NativeProcess, isolated } from './process'

type MeterResult = Meter & { fault: boolean; ready: boolean }
type DeviceResult = Device & { error?: string }
type WaveMap = Record<string, number[]>
type FileTrack = { name: string; kind: 'drums' | 'keys'; notes: NewNote[] }
export const emptyMeter: Meter = {
  frame: 0,
  peak: 0,
  playing: false,
  recording: false,
  loop: false,
  cycleStart: 0,
  cycleEnd: 0,
  click: false,
  clickPeak: 0,
  inputPeak: 0,
  dropouts: 0,
}
export const noDevice: Device = {
  name: '',
  connected: false,
  rate: RATE,
  buffer: 256,
  input: '',
  outputs: [],
  inputs: [],
}

function freezeKey(t: Channel, bpm: number) {
  return digest(JSON.stringify([bpm, t.clips, t.fx]))
}

export class AudioHost {
  private worker?: NativeProcess
  private sourceWaves = new Map<string, number[]>()
  private signature = ''
  private capture?: string
  private levelReset?: ReturnType<typeof setTimeout>
  private activeProject?: Project
  private activePlugins: string[] = []
  private pendingPlugins: string[] = []
  waves: WaveMap = {}
  warnings: string[] = []
  device: Device = noDevice
  meter: Meter = { ...emptyMeter }
  constructor(
    readonly exe: string,
    readonly files: Assets,
    readonly plugins: PluginRegistry,
    private lost: (e: Error) => void,
    private test = false,
  ) {}

  async start() {
    clearTimeout(this.levelReset)
    this.activeProject = undefined
    this.worker?.close()
    this.signature = ''
    this.worker = new NativeProcess(
      this.exe,
      (error) => {
        this.plugins.quarantine([...this.activePlugins, ...this.pendingPlugins])
        this.signature = ''
        this.capture = undefined
        this.meter = { ...emptyMeter }
        this.device = noDevice
        this.lost(error)
      },
      this.test,
    )
    const { protocol, rate } = await this.process.call<{ protocol: number; rate: number }>('ping')
    if (protocol !== 2 || rate !== RATE) throw new Error('Incompatible native engine')
    await this.configure('', '', 256)
  }
  private get process() {
    if (!this.worker) throw new Error('Audio engine unavailable')
    return this.worker
  }
  async configure(output: string, input: string, buffer: number) {
    const device = await this.process.call<DeviceResult>('device', { output, input, buffer })
    this.device = device
    return device.error
  }
  private encode(p: Project, live = false) {
    const warnings = new Set<string>(),
      keys = new Map<string, string>(),
      pluginKeys: string[] = []
    const channel = (source: Channel) => {
      const missing = source.fx.some(
        (f) => f.type === 'vst3' && f.enabled && this.plugins.get(f.plugin.key)?.version !== f.plugin.version,
      )
      const frozen = source.frozen
      let t = source
      if (
        missing &&
        frozen &&
        source.kind !== 'bus' &&
        source.kind !== 'master' &&
        frozen.source === freezeKey(source, p.bpm) &&
        existsSync(this.files.file('audio', frozen.asset.hash))
      ) {
        warnings.add('Frozen playback · ' + source.name)
        t = {
          ...source,
          fx: [],
          clips: [
            {
              id: 'frozen-' + source.id,
              label: source.name,
              type: 'audio',
              tick: 0,
              offsetFrames: 0,
              lengthFrames: Math.min(frozen.asset.frames, duration(p)),
              asset: frozen.asset,
            },
          ],
        }
      }
      return {
        ...t,
        clips: t.clips.map((c) => {
          let sourceKey: string, path: string | undefined
          if (c.type === 'audio') {
            sourceKey = c.asset.hash
            path = this.files.file('audio', c.asset.hash)
          } else {
            const notes = c.notes.map((n) => [n.tick, n.lengthTicks, n.pitch, n.velocity])
            sourceKey = digest(
              JSON.stringify([
                p.bpm,
                c.instrument,
                c.mood,
                c.toneAmount ?? 50,
                c.seed,
                c.generator,
                c.tick,
                clipFrames(c, p.bpm),
                notes,
              ]),
            )
          }
          const needsWave =
            live && !this.sourceWaves.has(sourceKey) && ![...keys.values()].includes(sourceKey)
          keys.set(c.id, sourceKey)
          return { ...c, sourceKey, path, needsWave }
        }),
        fx: t.fx.map((f) => {
          if (f.type !== 'vst3' || !f.enabled) return f
          const found = this.plugins.get(f.plugin.key)
          if (!found || f.plugin.version !== found.version) {
            warnings.add('VST3 bypassed · ' + f.plugin.name + ' ' + f.plugin.version)
            return { ...f, enabled: false }
          }
          pluginKeys.push(found.key)
          return {
            ...f,
            description: found.description,
            statePath: f.state ? this.files.file('states', f.state) : undefined,
          }
        }),
      }
    }
    const project = {
      ...p,
      frames: duration(p),
      tracks: p.tracks.map(channel),
      buses: p.buses.map(channel),
      master: channel(p.master),
    }
    return { project, keys, pluginKeys, warnings: [...warnings] }
  }
  /** Fader gestures affect monitoring immediately. Only the final edit changes the song. */
  async previewGain(project: Project, track: string, db: number) {
    if (this.activeProject !== project || this.recording || !this.meter.playing) return
    const source = channels(project).find((t) => t.id === track)
    if (!source) throw new Error('Channel not found')
    clearTimeout(this.levelReset)
    this.levelReset = setTimeout(() => {
      if (this.activeProject === project)
        void this.process
          .call('levels', {
            channels: channels(project).map(({ id, db, pan }) => ({ id, db, pan })),
          })
          .catch(() => {})
    }, 2500)
    this.levelReset.unref()
    await this.process.call('levels', { channels: [{ id: track, db, pan: source.pan }] })
  }
  async activate(p: Project) {
    if (this.capture) throw new Error('Stop recording first.')
    clearTimeout(this.levelReset)
    this.activeProject = undefined
    const encoded = this.encode(p, true)
    const { project, keys, pluginKeys, warnings } = encoded
    const signature = digest(
      JSON.stringify(project, (key, value) =>
        ['needsWave', 'db', 'pan', 'name', 'label'].includes(key) ? undefined : value,
      ),
    )
    if (signature === this.signature) {
      await this.process.call('levels', { channels: channels(p).map(({ id, db, pan }) => ({ id, db, pan })) })
    } else {
      this.pendingPlugins = pluginKeys
      try {
        const res = await this.process.call<{ waves: WaveMap; latency: number }>('load', { project })
        const next = new Map<string, number[]>()
        const waves: WaveMap = {}
        for (const [clip, key] of keys) {
          const wave = res.waves[key] ?? this.sourceWaves.get(key)
          if (wave) {
            next.set(key, wave)
            waves[clip] = wave
          }
        }
        this.activePlugins = pluginKeys
        this.waves = waves
        this.sourceWaves = next
        this.signature = signature
      } finally {
        this.pendingPlugins = []
      }
    }
    this.warnings = warnings
    this.activeProject = p
  }
  async poll() {
    const m = await this.process.call<MeterResult>('meter')
    if (m.fault) throw new Error('Non-finite audio from a plugin. Playback stopped.')
    this.device.connected = m.ready
    return (this.meter = m)
  }
  async audition(instrument: string, mood: string, pitch: number, velocity: number, toneAmount = 50) {
    if (!this.capture) await this.process.call('audition', { instrument, mood, pitch, velocity, toneAmount })
  }
  async transport(action: string, frame = 0, end = 0) {
    this.meter = await this.process.call<Meter>('transport', { action, frame, end })
    return this.meter
  }
  async render(p: Project, options: { track?: string; from?: number; to?: number; dest?: string } = {}) {
    const { project } = this.encode(p)
    if (options.track) {
      // Keep the common song end but avoid decoding unrelated sources for every stem.
      project.tracks = project.tracks.filter((t) => t.id === options.track)
      if (project.tracks.length !== 1) throw new Error('Choose a track to extract')
    }
    return isolated<Analysis>(this.exe, 'render', { project, from: 0, to: duration(p), ...options }, 180000)
  }
  /** Print selected channels at full precision. Bus and master processing
   * belong to playback, so they are never printed into this new source. */
  async renderMerge(p: Project, ids: string[]) {
    const tracks = mergeSources(p, ids)
    const clips = tracks.flatMap((t) => t.clips)
    if (!clips.length) throw new Error('Choose tracks with audio or notes to render.')
    const tick = Math.min(...clips.map((c) => c.tick))
    const subset: Project = {
      ...p,
      tracks: tracks.map((t) => ({ ...t, out: 'master', mute: false, solo: false })),
      buses: [],
      master: { ...p.master, mute: false, fx: [], db: 0, pan: 0 },
    }
    const { project, warnings } = this.encode(subset)
    if (warnings.some((w) => w.startsWith('VST3 bypassed')))
      throw new Error('Restore missing plug-ins before rendering, or keep the clips editable.')
    const from = frameAt(tick, p.bpm)
    // Preserve delay and plug-in tails up to the end of the song.
    const tails = tracks.some((t) => t.fx.some((f) => f.enabled && (f.type === 'echo' || f.type === 'vst3')))
    const to = tails
      ? duration(p)
      : Math.max(...clips.map((c) => frameAt(c.tick, p.bpm) + clipFrames(c, p.bpm)))
    project.frames = Math.max(project.frames, to)
    const credits = new Map<string, NonNullable<Asset['sources']>[number]>()
    for (const clip of clips) {
      if (clip.type !== 'audio') continue
      const { hash, credit, license, catalogId, sources } = clip.asset
      for (const entry of sources ?? [{ hash, credit, license, catalogId }])
        credits.set(JSON.stringify(entry), entry)
    }
    const dest = this.files.temp()
    try {
      const { frames } = await isolated<Analysis>(
        this.exe,
        'render',
        { project, from, to, dest, floatingPoint: true },
        180000,
      )
      const hash = await this.files.add(dest, 'audio')
      const asset: Asset = { hash, frames, rendered: true, sources: [...credits.values()] }
      return { tick, asset }
    } finally {
      await unlink(dest).catch(() => {})
    }
  }
  async snapshot(p: Project) {
    const { project, pluginKeys } = this.encode(p)
    if (!pluginKeys.length) return p
    const states = await isolated<Record<string, string>>(this.exe, 'states', { project })
    const copy = structuredClone(p)
    for (const t of channels(copy))
      for (const f of t.fx) {
        if (f.type === 'vst3' && states[f.id])
          f.state = await this.files.state(Buffer.from(states[f.id], 'base64'))
      }
    for (const t of copy.tracks) {
      const inserts = t.fx.filter((f) => f.type === 'vst3' && f.enabled)
      if (
        !inserts.length ||
        inserts.some((f) => f.type === 'vst3' && this.plugins.get(f.plugin.key)?.version !== f.plugin.version)
      )
        continue
      const dest = this.files.temp()
      const { pan, db } = t
      try {
        // Freeze at unity before the fader. The destination bus remains editable on any machine.
        t.db = 0
        t.pan = 0
        const { frames } = await this.render(copy, { track: t.id, dest })
        const hash = await this.files.add(dest, 'audio')
        t.frozen = { asset: { hash, frames }, source: freezeKey(t, copy.bpm) }
      } finally {
        t.db = db
        t.pan = pan
        await unlink(dest).catch(() => {})
      }
    }
    return copy
  }
  async midi(p: Project, dest: string, track?: string) {
    await isolated(this.exe, 'writeMidi', { project: p, dest, track })
  }
  async ingest(path: string): Promise<Asset> {
    await requireFile(path, 512 * 1024 * 1024)
    const dest = this.files.temp()
    try {
      const { frames } = await isolated<{ frames: number }>(this.exe, 'convert', { path, dest })
      const hash = await this.files.add(dest, 'audio')
      const original = await this.files.add(path, 'originals')
      return { hash, original, frames }
    } finally {
      await unlink(dest).catch(() => {})
    }
  }
  async import(path: string, tick: number): Promise<Edit[]> {
    if (['.mid', '.midi'].includes(extname(path).toLowerCase())) {
      const tracks = await isolated<FileTrack[]>(this.exe, 'readMidi', { path })
      return edits.parse(tracks.map((t) => ({ ...t, op: 'importMidi', tick })))
    }
    return [
      {
        op: 'importAudio',
        tick,
        name: basename(path, extname(path)).slice(0, 88) || 'Audio',
        asset: await this.ingest(path),
      },
    ]
  }
  get recording() {
    return !!this.capture
  }
  async startRecording() {
    if (this.capture) throw new Error('Already recording')
    const path = this.files.temp()
    this.capture = path
    try {
      await this.process.call('record', { dest: path })
    } catch (e) {
      this.capture = undefined
      throw e
    }
  }
  async finishRecording(bpm: number) {
    const dest = this.capture
    if (!dest) throw new Error('Not recording')
    const take = await this.process.call<{ frames: number; start: number; dropouts: number }>('stopRecording')
    this.capture = undefined
    if (!existsSync(dest) || !take.frames) throw new Error('No audio was recorded. Check the input device.')
    const hash = await this.files.add(dest, 'audio')
    await unlink(dest)
    return { asset: { hash, frames: take.frames }, tick: tickAt(take.start, bpm), dropouts: take.dropouts }
  }
  close() {
    clearTimeout(this.levelReset)
    this.worker?.close()
  }
}
