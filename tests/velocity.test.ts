import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../packages/model/edit'
import { demo } from '../packages/model/demo'
import { fresh } from '../packages/model/project'
import { interpret } from '../packages/model/intent'
import { describe } from '../packages/model/describe'
import { velocityPositions } from '../apps/desktop/renderer/components/velocity'

test('velocity edits address note IDs, clamp relative values and preserve timing', () => {
  const p = demo()
  const c = p.tracks[2].clips[0]
  assert(c.type === 'pattern')
  const notes = c.notes.slice(0, 2).map((n) => n.id)
  const changed = apply(p, [
    { op: 'velocity', clip: c.id, notes, value: 124 },
    { op: 'velocity', clip: c.id, notes, delta: 12 },
  ]).project
  const after = changed.tracks[2].clips[0]
  assert(after.type === 'pattern')
  assert.deepEqual(
    after.notes,
    c.notes.map((n, i) => (i < 2 ? { ...n, velocity: 127 } : n)),
  )
  assert(describe(p, changed).every((line) => line.includes('velocity')))
  const quiet = apply(changed, [{ op: 'velocity', clip: c.id, delta: -126 }]).project.tracks[2].clips[0]
  assert(quiet.type === 'pattern' && quiet.notes.every((n) => n.velocity === 1))
  for (const invalid of [
    {},
    { value: 0 },
    { value: 128 },
    { value: 13, delta: 4 },
    { notes: [notes[0], notes[0]], value: 80 },
  ]) {
    assert.throws(() => apply(p, [{ op: 'velocity', clip: c.id, ...invalid }]))
  }
})
test('onset groups have distinct velocity handles and no timing edits', () => {
  const notes = [64, 60, 67, 55].map((pitch) => ({
    id: String(pitch),
    pitch,
    velocity: 90,
    tick: 480,
    lengthTicks: 240,
  }))
  const positions = velocityPositions(notes, 3840, 640)
  assert.deepEqual([...positions.values()], [80, 90, 100, 110])
  assert(notes.every((n) => n.tick === 480))
  assert.equal(positions.get('55'), 80)
})
test('English and Korean offline commands target the same edit model', () => {
  const project = demo()
  const ctx = { project, tick: 0, track: project.tracks[2].id, clip: project.tracks[2].clips[0].id }
  assert.deepEqual(interpret('Set velocity to 72', ctx), interpret('벨로시티 72', ctx))
  assert.deepEqual(interpret('velocity -8', ctx), [{ op: 'velocity', clip: ctx.clip, delta: -8 }])
  assert.deepEqual(
    interpret('Bright piano for 4 bars at bar 9', ctx),
    interpret('9마디부터 밝은 피아노 4마디', ctx),
  )
  assert.equal(interpret('Give the drums more punch', ctx).length, 2)
  assert.deepEqual(interpret('Add 4 bars of dreamy pads', ctx), [
    { op: 'generate', kind: 'pad', bar: 1, bars: 4, mood: 'dreamy', seed: 5 },
  ])
  assert.throws(() => interpret('set velocity to 90', { project: fresh(), tick: 0 }))
})
test('a ramp follows onset time and grouped transforms are atomic for large selections', () => {
  const p = demo()
  const c = p.tracks[0].clips[2]
  assert(c.type === 'pattern')
  const notes = c.notes.map((n) => n.id)
  assert(notes.length > 64)
  const adjusted = apply(p, [
    { op: 'velocityRamp', clip: c.id, notes, from: 117, to: 10 },
    { op: 'shiftNotes', clip: c.id, notes, semitones: 2 },
  ]).project.tracks[0].clips[2]
  assert(adjusted.type === 'pattern')
  const last = Math.max(...c.notes.map((n) => n.tick))
  for (const [i, n] of adjusted.notes.entries()) {
    assert.equal(n.pitch, c.notes[i].pitch + 2)
    assert.equal(n.velocity, Math.round(117 - (107 * n.tick) / last))
  }
  assert.throws(() => apply(p, [{ op: 'shiftNotes', clip: c.id, notes, ticks: -1 }]))
  assert.equal(c.notes[0].tick, 0)
})
test('interprets named keys, flats, sharps, swing and velocity ramps', () => {
  const project = demo()
  const ctx = { project, tick: 0, clip: project.tracks[2].clips[0].id }
  const [a] = interpret('Bright piano in Eb major with 64% swing', ctx)
  assert(a.op === 'generate')
  assert.deepEqual(a.feel, { tonic: 'D#', scale: 'major', swing: 64 })
  const [b] = interpret('F# 단조에 몽환적인 패드 8마디 스윙 57', ctx)
  assert(b.op === 'generate')
  assert.deepEqual(b.feel, { tonic: 'F#', scale: 'minor', swing: 57 })
  assert.deepEqual(interpret('Crescendo from 25 to 96', ctx), [
    { op: 'velocityRamp', clip: ctx.clip, from: 25, to: 96 },
  ])
})
