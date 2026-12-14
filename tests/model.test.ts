import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../packages/model/edit'
import {
  BAR,
  RATE,
  clipFrames,
  duration,
  frameAt,
  fresh,
  id,
  validateProject,
} from '../packages/model/project'
import { demo } from '../packages/model/demo'
import { publicEdits } from '../packages/model/commands'
import { Session } from '../packages/session/session'

test('96 BPM demo and bar boundaries have exact frame counts', () => {
  const p = demo()
  assert.equal(duration(p), 40 * RATE)
  assert.equal(frameAt(BAR * 8, 96), 960000)
  assert.equal(frameAt(BAR * 12, 96), 1440000)
})
test('same name is safe, new aliases are local, names are never mutation targets', () => {
  const p = demo()
  const actions = publicEdits.parse([
    { op: 'generate', kind: 'pad', name: 'Keys', as: 'pad', bar: 9 },
    { op: 'mix', track: '$pad', db: -9, out: p.buses[0].id },
    { op: 'effect', track: '$pad', type: 'echo' },
  ])
  const p2 = apply(p, actions).project
  assert.equal(p2.tracks.at(-1)?.db, -9)
  assert.deepEqual(p2.tracks[2], p.tracks[2])
  assert.throws(() => apply(p2, [{ op: 'mix', track: '$pad', db: 0 }]))
  assert.throws(() => apply(p2, [{ op: 'mix', track: 'Keys', db: 0 }]))
})
test('invalid batch rejects all changes and file insertion is not public', () => {
  const p = demo(),
    before = structuredClone(p)
  assert.throws(() =>
    apply(p, [
      { op: 'tempo', bpm: 110 },
      { op: 'mix', track: p.buses[0].id, out: p.buses[0].id },
    ]),
  )
  assert.throws(() => publicEdits.parse([{ op: 'mix', track: 'master', volume: 2 }]))
  assert.throws(() =>
    publicEdits.parse([
      { op: 'importAudio', tick: 0, name: 'Test', asset: { hash: 'a'.repeat(64), frames: 10 } },
    ]),
  )
  assert.deepEqual(p, before)
})
test('editing tempo leaves imported frames alone, split preserves total frames', () => {
  const p = apply(fresh(), [
    { op: 'importAudio', name: 'test', tick: 0, asset: { hash: 'f'.repeat(64), frames: 96000 } },
  ]).project
  for (const bpm of [48, 96, 192]) {
    const changed = apply(p, [{ op: 'tempo', bpm }]).project
    assert.equal(clipFrames(changed.tracks[0].clips[0], bpm), 96000)
    const split = apply(changed, [{ op: 'split', clip: changed.tracks[0].clips[0].id, tick: 401 }]).project
    assert.equal(
      split.tracks[0].clips.reduce((total, c) => total + clipFrames(c, bpm), 0),
      96000,
    )
  }
})
test('piano roll validates boundaries, transposes notes and duplicates independent IDs', () => {
  const p = apply(fresh(), [{ op: 'generate', empty: true, bars: 1, kind: 'keys' }]).project
  const clip = p.tracks[0].clips[0].id
  const added = apply(p, [
    { op: 'addNotes', clip, notes: [{ pitch: 60, tick: 0, lengthTicks: 960, velocity: 90 }] },
  ])
  const result = apply(added.project, [
    { op: 'editNote', note: added.note!, clip, changes: { tick: 240, velocity: 88 } },
    { op: 'transpose', clip, semitones: 3 },
    { op: 'quantize', clip, grid: 960 },
    { op: 'duplicate', clip },
  ])
  const [a, b] = result.project.tracks[0].clips
  assert(a.type === 'pattern' && b.type === 'pattern')
  assert.equal(a.notes[0].pitch, 63)
  assert.equal(a.notes[0].tick, 0)
  assert.equal(a.notes[0].velocity, 88)
  assert.notEqual(a.notes[0].id, b.notes[0].id)
  assert.throws(() =>
    apply(result.project, [{ op: 'editNote', note: added.note!, clip, changes: { tick: BAR } }]),
  )
  assert.throws(() => apply(result.project, [{ op: 'transpose', clip, semitones: 66 }]))
  b.notes[0].id = a.notes[0].id
  assert.throws(() => validateProject(result.project))
})
function session() {
  const loaded: number[] = []
  const s = new Session(demo(), {
    activate: async (p) => {
      if (p.bpm === 87) throw new Error('engine failure')
      loaded.push(p.bpm)
    },
    changed: () => {},
    report: (e) => assert.fail(String(e)),
  })
  return { s, loaded }
}
test('session serializes competing requests and replays each ID only once', async () => {
  const { s, loaded } = session()
  const req = s.request([{ op: 'tempo', bpm: 100 }])
  const other = s.request([{ op: 'tempo', bpm: 120 }])
  const [first, second] = await Promise.allSettled([s.edit(req), s.edit(other)])
  assert.equal(first.status, 'fulfilled')
  assert.equal(second.status, 'rejected')
  assert((await s.edit(req)).duplicate)
  await assert.rejects(s.edit({ ...other, requestId: req.requestId }), /reused/)
  assert.deepEqual(loaded, [100])
})
test('preview auditions both sides, commit has one undo, stale approvals fail', async () => {
  const { s, loaded } = session()
  const proposal = await s.edit(
    s.request([
      { op: 'tempo', bpm: 120 },
      { op: 'generate', kind: 'pad' },
    ]),
    'test',
  )
  assert(!s.dirty)
  assert.equal(s.confirmed.bpm, 96)
  await assert.rejects(s.edit(s.request([{ op: 'tempo', bpm: 101 }])))
  await s.review(proposal.preview!, 'toggle')
  await s.review(proposal.preview!, 'commit')
  assert.equal(s.current.tracks.length, 6)
  await assert.rejects(s.review(proposal.preview!, 'commit'))
  await s.history('undo')
  assert(!s.dirty)
  assert.equal(s.current.tracks.length, 5)
  assert.deepEqual(loaded, [120, 96, 120, 96])
  await s.history('redo')
  assert(s.dirty)
  await assert.rejects(s.history('undo', 1))
})
test('failed activation and failed save preserve the last known state', async () => {
  const { s, loaded } = session()
  await assert.rejects(s.edit(s.request([{ op: 'tempo', bpm: 87 }])), /engine failure/)
  assert.equal(s.state().revision, 0)
  assert.deepEqual(loaded, [96])
  const request = s.request([{ op: 'tempo', bpm: 101 }])
  await s.edit({ ...request, requestId: id() })
  await assert.rejects(
    s.save(async () => {
      throw new Error('no disk space')
    }),
  )
  assert(s.dirty)
  await s.save(async () => {})
  assert(!s.dirty)
})

test('a generated ensemble shares harmonic changes and swing without shifting the drum map', () => {
  const make = (swing: number) => {
    const feel = { tonic: 'D' as const, scale: 'minor' as const, swing }
    return apply(fresh(), [
      { op: 'generate', kind: 'bass', bars: 1, feel },
      { op: 'generate', kind: 'drums', bars: 1, feel },
    ]).project
  }
  const straight = make(50),
    swung = make(65)
  const bass = swung.tracks[0].clips[0],
    drum = swung.tracks[1].clips[0],
    initial = straight.tracks[1].clips[0]
  assert(bass.type === 'pattern' && drum.type === 'pattern' && initial.type === 'pattern')
  assert.equal(bass.notes[0].pitch % 12, 2)
  assert.equal(bass.notes[1].tick, 1584)
  assert.deepEqual(
    drum.notes.map((n) => n.pitch),
    initial.notes.map((n) => n.pitch),
  )
  assert(drum.notes.some((n, i) => n.tick > initial.notes[i].tick))
})
