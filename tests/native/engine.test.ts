import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Readable } from 'node:stream'
import { Catalog } from '../../apps/desktop/main/catalog'
import { exportStems } from '../../apps/desktop/main/storage/stems'
import { AudioHost } from '../../apps/desktop/main/native/audio'
import { binaryAt } from '../../apps/desktop/main/native/process'
import { PluginRegistry } from '../../apps/desktop/main/native/plugins'
import { Assets, fileHash } from '../../apps/desktop/main/storage/files'
import { Projects } from '../../apps/desktop/main/storage/project'
import { demo } from '../../packages/model/demo'
import { apply } from '../../packages/model/edit'
import { interpret } from '../../packages/model/intent'
import { Session } from '../../packages/session/session'
import { BAR, RATE, duration, fresh, type Project } from '../../packages/model/project'

const exe = binaryAt(resolve('dist'))
const plugin = resolve('.build/OTD Test Gain.vst3')
async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'otd-native-'))
  const assets = new Assets(root)
  await assets.init()
  const errors: Error[] = []
  const plugins = new PluginRegistry(exe, join(root, 'plugins.json'))
  const host = new AudioHost(exe, assets, plugins, (e) => errors.push(e), true)
  t.after(async () => {
    host.close()
    await rm(root, { recursive: true, force: true })
    assert.deepEqual(errors, [])
  })
  await host.start()
  return { host, projects: new Projects(host), root }
}
function tone() {
  const bytes = Buffer.alloc(44 + 44100 * 2 * 2)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(44100, 24)
  bytes.writeUInt32LE(88200, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  for (let i = 0; i < 44100 * 2; i++)
    bytes.writeInt16LE(Math.round(3000 * Math.sin((i * 440 * 2 * Math.PI) / 44100)), 44 + 2 * i)
  return bytes
}
const pattern = (kind: 'keys' | 'pad' = 'keys') => apply(fresh(), [{ op: 'generate', kind, bars: 1 }]).project
test('engine 48 kHz render, audible signal and meter clock', async (t) => {
  const { host } = await setup(t)
  const p = demo()
  await host.activate(p)
  assert.equal(Object.keys(host.waves).length, 14)
  const dest = host.files.temp()
  const stats = await host.render(p, { dest })
  assert.equal(stats.frames, 1920000)
  assert.equal(stats.rate, 48000)
  assert(stats.peakDbFS <= -0.999 && stats.peakDbFS >= -1.1)
  assert(stats.rmsDbFS < -12 && stats.rmsDbFS > -21)
  assert.equal(stats.clippedSamples, 0)
  const wav = await readFile(dest)
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
  const chunks = new Map<string, number>()
  for (let i = 12; i + 8 <= wav.length;) {
    const size = wav.readUInt32LE(i + 4)
    chunks.set(wav.toString('ascii', i, i + 4), i + 8)
    i += 8 + size + (size % 2)
  }
  const fmt = chunks.get('fmt ')!
  assert.equal(wav.readUInt32LE(fmt + 4), RATE)
  assert.equal(wav.readUInt16LE(fmt + 14), 24)
  assert.equal(wav.readUInt16LE(fmt + 2), 2)
  assert.equal(wav.readUInt32LE(chunks.get('data')! - 4), 1920000 * 6)
  await host.transport('play')
  await wait(90)
  const meter = await host.poll()
  assert(meter.frame > 0 && meter.peak > 0)
  await host.transport('home')
  assert.equal(host.meter.frame, 0)
})
test('track tap ignores bus and master gain, while full mix responds', async (t) => {
  const { host } = await setup(t)
  const p = apply(pattern(), [{ op: 'bus', name: 'Room', as: 'bus' }]).project
  const track = p.tracks[0].id,
    bus = p.buses[0].id
  const x = apply(p, [{ op: 'mix', track, out: bus }]).project
  const y = apply(x, [
    { op: 'mix', track: bus, db: -6 },
    { op: 'mix', track: 'master', db: -6 },
  ]).project
  const [a, b] = [host.files.temp(), host.files.temp()]
  await host.render(x, { track, dest: a })
  await host.render(y, { track, dest: b })
  assert.equal(await fileHash(a), await fileHash(b))
  const before = await host.render(x),
    after = await host.render(y)
  assert(Math.abs(after.rmsDbFS - before.rmsDbFS + 12) < 0.01)
})
test('import 44.1 kHz, change tempo, preserve full two-second audio at all speeds', async (t) => {
  const { host } = await setup(t)
  const src = host.files.temp()
  await writeFile(src, tone())
  const p = apply(fresh(), await host.import(src, 0)).project
  for (const bpm of [48, 96, 192]) {
    const changed = { ...p, bpm }
    const stats = await host.render(changed, { from: RATE * 1.75, to: RATE * 2 })
    assert(stats.rmsDbFS > -30)
  }
})
test('MIDI 960 PPQ round trip and note edit actually change samples', async (t) => {
  const { host } = await setup(t)
  const p = pattern(),
    dest = host.files.temp('.mid')
  const c = p.tracks[0].clips[0]
  assert(c.type === 'pattern')
  await host.midi(p, dest)
  const imported = apply(fresh(), await host.import(dest, 0)).project
  const actual = imported.tracks[0].clips[0]
  assert(actual.type === 'pattern')
  const values = (notes: typeof c.notes) =>
    notes.map((n) => [n.pitch, n.tick, n.lengthTicks, n.velocity]).sort()
  assert.deepEqual(values(actual.notes), values(c.notes))
  const changed = apply(p, [{ op: 'transpose', clip: c.id, semitones: 7 }]).project
  const a = host.files.temp(),
    b = host.files.temp()
  await host.render(p, { dest: a })
  await host.render(changed, { dest: b })
  assert.notEqual(await fileHash(a), await fileHash(b))
})
test('real VST3 gain, saved state, missing-plugin freeze and re-open from a new library', async (t) => {
  const { host, projects, root } = await setup(t)
  await host.plugins.register(plugin)
  const [{ controls, ...ref }] = host.plugins.list()
  assert.equal(controls[0].name, 'Gain')
  const p = pattern()
  const track = p.tracks[0].id
  const wet = apply(p, [
    { op: 'insertVst', track, plugin: ref, params: { [controls[0].id]: controls[0].value } },
    { op: 'mix', track, db: -4, pan: 0.2 },
  ]).project
  const dry = apply(p, [{ op: 'mix', track, db: -4, pan: 0.2 }]).project
  await host.activate(wet)
  const signal = async (project: Project) => (await host.render(project, { track })).rmsDbFS
  const before = await signal(dry),
    after = await signal(wet)
  assert(Math.abs(before - after - 6) < 0.01)
  const folder = join(root, 'Demo.otdproject')
  await projects.save(folder, wet)
  const reload = (await projects.open(folder)).project
  const fx = reload.tracks[0].fx[0]
  assert(fx.type === 'vst3' && fx.state)
  assert(reload.tracks[0].frozen)
  assert(Math.abs((await signal(reload)) - after) < 0.01)
  const other = await setup(t)
  const local = (await other.projects.open(folder)).project
  await other.host.activate(local)
  assert(other.host.warnings.some((x) => x.includes('Frozen playback')))
  assert(Math.abs((await other.host.render(local, { track })).rmsDbFS - after) < 0.01)
})
test('test input goes through native recording FIFO, file round trip and corruption rejection', async (t) => {
  const { host, root, projects } = await setup(t)
  const p = pattern()
  await host.activate(p)
  await host.transport('seek', RATE)
  await host.startRecording()
  await wait(170)
  const take = await host.finishRecording(p.bpm)
  assert.equal(take.dropouts, 0)
  assert(take.asset.frames > 5000)
  assert(take.tick > 0)
  const session = apply(fresh(), [{ op: 'importAudio', asset: take.asset, tick: BAR, name: 'Take' }]).project
  const folder = join(root, 'Take.otdproject')
  await projects.save(folder, session)
  const loaded = (await projects.open(folder)).project
  assert((await host.render(loaded)).rmsDbFS > -45)
  assert.equal(duration(loaded), 120000 + take.asset.frames)
  await writeFile(join(folder, 'audio', take.asset.hash + '.wav'), 'damaged')
  await assert.rejects(projects.open(folder), /hash mismatch/)
})
test('halving velocity lowers the rendered level by 6.02 dB and survives project and MIDI round trips', async (t) => {
  const { host, projects, root } = await setup(t)
  const p = pattern()
  const clip = p.tracks[0].clips[0].id
  const high = apply(p, [{ op: 'velocity', clip, value: 100 }]).project
  const low = apply(high, [{ op: 'velocity', clip, value: 50 }]).project
  await host.activate(high)
  await host.audition('keys', 'warm', 64, 100)
  assert.equal((await host.poll()).frame, 0)
  const [a, b] = [await host.render(high), await host.render(low)]
  assert(Math.abs(a.rmsDbFS - b.rmsDbFS - 6.0206) < 0.01)
  const path = join(root, 'Dynamics.otdproject')
  await projects.save(path, low)
  const { project } = await projects.open(path)
  const dest = host.files.temp('.mid')
  await host.midi(project, dest)
  const restored = apply(fresh(), await host.import(dest, 0)).project.tracks[0].clips[0]
  assert(restored.type === 'pattern' && restored.notes.every((n) => n.velocity === 50))
})
test('stem pack renders aligned audio, loads through the library and rejects altered files or external media', async (t) => {
  const { host, root } = await setup(t)
  const p = apply(pattern(), [
    { op: 'generate', kind: 'pad', name: '드림 / air', bar: 2, bars: 1, mood: 'dreamy' },
  ]).project
  const folder = join(root, 'pack.otdstems')
  const meta = { credit: 'An artist', license: 'For this test', tail: 0.25 }
  await exportStems(host, p, folder, meta)
  await assert.rejects(exportStems(host, p, folder, meta), /new folder/)
  let bad = false
  const base = 'https://audio.example/pack/'
  const library = new Catalog(host, async (url) => {
    assert(url.href.startsWith(base))
    const file = join(folder, decodeURIComponent(url.pathname.split('/').at(-1)!))
    const data = await readFile(file)
    if (bad && file.endsWith('wav')) data[256] ^= 1
    return Readable.from([data.subarray(0, 32), data.subarray(32)])
  })
  const entries = await library.load(base + 'catalog.json')
  assert.equal(entries.length, 2)
  assert.equal(entries[1].mood, 'dreamy')
  assert.throws(() => library.get(entries[1].id), /Download/)
  const [a, b] = [await library.download(entries[0].id), await library.download(entries[1].id)]
  assert.equal(a.asset.frames, duration(p) + RATE / 4)
  assert.equal(a.asset.frames, b.asset.frames)
  assert.equal(b.asset.credit, meta.credit)
  assert.equal(b.asset.license, meta.license)
  assert.equal(b.name, p.tracks[1].name)
  bad = true
  await assert.rejects(library.download(entries[1].id), /hash mismatch/)
  await assert.rejects(library.load('http://example.org/a.wav'), /HTTPS/)
  const path = join(folder, 'catalog.json')
  const index = JSON.parse(await readFile(path, 'utf8'))
  index.stems[0].url = 'https://other.example/foo.wav'
  await writeFile(path, JSON.stringify(index))
  await assert.rejects(library.load(base + 'catalog.json'), /origin/)
})
test('live click and region looping stay out of audio exports', async (t) => {
  const { host } = await setup(t)
  const p = fresh()
  await host.activate(p)
  await host.transport('click')
  await host.transport('play')
  await wait(50)
  const meter = await host.poll()
  assert(meter.click && meter.clickPeak > 0.05 && meter.peak > 0.05)
  await host.transport('cycle', 7200, 9600)
  await wait(130)
  const playing = await host.poll()
  assert(playing.loop && playing.playing && playing.frame >= 7200 && playing.frame < 9600)
  await host.transport('loop')
  assert(!host.meter.loop && !host.meter.cycleEnd)
  await assert.rejects(host.transport('cycle', 5500, 4500), /Invalid loop/)
  assert.equal((await host.render(p)).peakDbFS, -120)
  await host.transport('home')
  await host.startRecording()
  await wait(110)
  const during = await host.poll()
  assert(during.recording && during.inputPeak > 0.15 && during.inputPeak < 0.2)
  await host.finishRecording(p.bpm)
})

test('funk on notes changes samples and a tempo-synced Pocket shapes an imported recording', async (t) => {
  const { host } = await setup(t)
  const p = pattern()
  const track = p.tracks[0],
    clip = track.clips[0]
  const edits = interpret('more funckey', { project: p, tick: 0, track: track.id, clip: clip.id })
  const changed = apply(p, edits).project
  const [dry, groove] = [host.files.temp(), host.files.temp()]
  const a = await host.render(p, { dest: dry })
  const b = await host.render(changed, { dest: groove })
  assert.equal(a.frames, b.frames)
  assert.notEqual(await fileHash(dry), await fileHash(groove))
  assert(b.rmsDbFS > -45 && b.clippedSamples === 0)
  const audio = apply(fresh(), await host.import(dry, 0)).project
  const main = audio.tracks[0]
  const gate = interpret('more funckey', { project: audio, tick: 0, track: main.id, clip: main.clips[0].id })
  const withGate = apply(audio, gate).project
  assert.equal(withGate.tracks.length, 1)
  const insert = withGate.tracks[0].fx[0]
  assert.equal(insert.type, 'pocket')
  const dryStats = await host.render(audio)
  const wetStats = await host.render(withGate)
  assert(wetStats.rmsDbFS < dryStats.rmsDbFS - 0.5)
  assert(wetStats.rmsDbFS > dryStats.rmsDbFS - 12)
  const bypass = apply(withGate, [
    { op: 'setEffect', track: main.id, effect: insert.id, enabled: false },
  ]).project
  const neutral = apply(withGate, [
    { op: 'setEffect', track: main.id, effect: insert.id, params: { Depth: 0 } },
  ]).project
  assert.deepEqual(await host.render(bypass), dryStats)
  assert.deepEqual(await host.render(neutral), dryStats)
  const faster = apply(withGate, [{ op: 'tempo', bpm: 122 }]).project
  const fasterStats = await host.render(faster)
  assert.notEqual(fasterStats.rmsDbFS, wetStats.rmsDbFS)
  assert.equal(fasterStats.frames, wetStats.frames)
  await host.activate(withGate)
  await host.transport('play')
  await wait(95)
  assert((await host.poll()).peak > 0)
})

test('stereo merge preserves track FX, gain, pan, start, shared bus, headroom and portable playback', async (t) => {
  const { host, root, projects } = await setup(t)
  const project = apply(fresh(), [
    { op: 'bus', name: 'Group', as: 'bus' },
    { op: 'generate', kind: 'keys', bars: 2, bar: 2, as: 'keys' },
    { op: 'generate', kind: 'bass', bars: 1, bar: 3, as: 'bass' },
    { op: 'mix', track: '$keys', out: '$bus', db: 3, pan: 0.25 },
    { op: 'mix', track: '$bass', out: '$bus', db: 6, pan: -0.23 },
    { op: 'mix', track: '$bus', db: -7, pan: 0.12 },
    { op: 'effect', track: '$keys', type: 'eq', params: { High: 4, Low: 4 } },
    { op: 'effect', track: '$bass', type: 'compressor', params: { Threshold: -9 } },
    { op: 'effect', track: '$bus', type: 'echo' },
    { op: 'mix', track: 'master', db: -3 },
  ]).project
  const original = host.files.temp()
  const stats = await host.render(project, { dest: original })
  const session = new Session(project, {
    activate: (p) => host.activate(p),
    changed: () => {},
    report: assert.fail,
    renderMerge: (p, ids) => host.renderMerge(p, ids),
  })
  t.after(() => session.dispose())
  const actions = interpret('merge tracks 1 and 2 as audio', { project, tick: 0 })
  const proposal = await session.edit(session.request(actions), 'Merge as audio')
  const next = session.current
  assert.equal(next.tracks.length, 1)
  const target = next.tracks[0]
  assert.equal(target.out, project.buses[0].id)
  assert.deepEqual(target.fx, [])
  assert.equal(target.db, 0)
  assert.equal(target.pan, 0)
  assert.equal(target.clips[0].tick, BAR)
  const c = target.clips[0]
  assert(c.type === 'audio' && c.asset.rendered)
  const wave = await readFile(host.files.file('audio', c.asset.hash))
  assert.equal(wave.readUInt16LE(wave.indexOf('fmt ') + 8 + 14), 32)
  const after = host.files.temp()
  assert.deepEqual(await host.render(next, { dest: after }), stats)
  assert.equal(await fileHash(original), await fileHash(after))
  await session.review(proposal.preview!, 'commit')
  const path = join(root, 'Printed.otdproject')
  await session.save((p) => projects.save(path, p))
  const portable = await projects.open(path)
  assert.deepEqual(await host.render(portable.project), stats)
  await session.history('undo')
  assert.deepEqual(session.current, project)
  await session.history('redo')
  assert.equal(session.current.tracks[0].kind, 'audio')
})

test('stereo prints retain attribution, omit unrelated channels and include effect tails', async (t) => {
  const { host } = await setup(t)
  const src = host.files.temp()
  await writeFile(src, tone())
  const asset = { ...(await host.ingest(src)), credit: 'Guitarist', license: 'Studio recording' }
  const p = apply(fresh(), [
    { op: 'importAudio', name: 'Guitar', asset, tick: 0 },
    { op: 'generate', kind: 'bass', bars: 1 },
    { op: 'generate', kind: 'lead', bars: 2 },
  ]).project
  p.tracks[0].mute = true
  p.tracks[2].solo = true
  const changed = apply(p, [
    { op: 'effect', track: p.tracks[0].id, type: 'echo', params: { Delay: 720, Mix: 45 } },
  ]).project
  const tracks = changed.tracks.slice(0, 2).map((t) => t.id)
  const printed = await host.renderMerge(changed, tracks)
  assert.equal(printed.asset.frames, duration(changed))
  assert.equal(printed.asset.sources?.[0].credit, asset.credit)
  assert.equal(printed.asset.sources?.[0].license, asset.license)
  const result = apply(changed, [{ op: 'renderedMerge', tracks, ...printed }]).project
  assert.equal(result.tracks.length, 2)
  assert.deepEqual(result.tracks[1], p.tracks[2])
  const signal = await host.render(result, {
    track: tracks[0],
    from: Math.round(RATE * 2.55),
    to: Math.round(RATE * 2.68),
  })
  assert(signal.rmsDbFS > -50)
  const silence = await host.render(result, { track: tracks[0], from: RATE * 3, to: RATE * 4 })
  assert.equal(silence.peakDbFS, -120)
})

test('warmth changes rendered audio and persists through project save and reload', async (t) => {
  const { host, root, projects } = await setup(t)
  const p = pattern()
  const c = p.tracks[0].clips[0]
  const next = apply(
    p,
    interpret('Make it warmer', { project: p, tick: 0, clip: c.id, track: p.tracks[0].id }),
  ).project
  await host.activate(p)
  const before = await host.render(p)
  await host.activate(next)
  await host.audition('keys', 'warm', 64, 94, 70)
  const after = await host.render(next)
  assert(after.rmsDbFS < before.rmsDbFS)
  const folder = join(root, 'Warm.otdproject')
  await projects.save(folder, next)
  const restored = (await projects.open(folder)).project
  assert.deepEqual(restored.tracks[0].clips, next.tracks[0].clips)
  assert.equal((await host.render(restored)).rmsDbFS, after.rmsDbFS)
  assert.equal((await host.render(p)).rmsDbFS, before.rmsDbFS)
})
