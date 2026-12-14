import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demo } from '../packages/model/demo'
import { publicEdits } from '../packages/model/commands'
import { apply } from '../packages/model/edit'
import { navigate } from '../packages/model/intent/view'
import { interpret, planCommand, type Context } from '../packages/model/intent'
import { BAR, fresh, makeChannel, validateProject } from '../packages/model/project'
import { Session } from '../packages/session/session'
import { layoutClips } from '../apps/desktop/renderer/components/clip-layout'

function setup() {
  const project = demo()
  const [drums, bass, keys] = project.tracks
  const clip = keys.clips[0]
  assert(clip.type === 'pattern')
  const ctx: Context = { project, tick: 0, clip: clip.id, track: keys.id }
  return { project, drums, bass, keys, clip, ctx, run: (s: string) => interpret(s, ctx) }
}

test('reported misspellings route to the selection and never generate tracks', () => {
  const { ctx, keys, drums, clip, run } = setup()
  const query = planCommand('merge trak', ctx)
  assert(query.kind === 'pick' && query.op === 'mergeTracks')
  assert.deepEqual(query.tracks, [keys.id])
  const multi = { ...ctx, tracks: [keys.id, drums.id] }
  assert.deepEqual(interpret('merge trak', multi), [
    { op: 'mergeTracks', tracks: multi.tracks, mode: 'clips' },
  ])
  for (const s of [
    'remove trak',
    'remove track',
    'delete this track',
    'please remove selected track',
    '트랙 삭제해줘',
    '현재 트랙 지워줘',
  ])
    assert.deepEqual(run(s), [{ op: 'removeTrack', track: keys.id }], s)
  for (const s of [
    'more funckey',
    'More Funky!',
    'make it funkier',
    'more funky',
    'more funkey',
    'a bit more funky',
    '좀 더 펑키하게 해줘',
    '더 그루비하게',
  ])
    assert(
      run(s).every((a) => a.op === 'groove' && a.clip === clip.id && a.style === 'funk'),
      s,
    )
})

test('explicit track names, numbers and lists are resolved in requested order', () => {
  const { ctx, keys, bass, drums, run } = setup()
  for (const s of [
    'merge drums and bass',
    'merge tracks 1 and 2',
    'merge tracks one and two',
    'combine 1, 2',
    'merge track 1 with track 2',
    '1번 트랙과 2번 트랙 합쳐줘',
    '1번이랑 2번만 합쳐줘',
    '드럼이랑 베이스 트랙 병합해줘',
    'merge traks 1-2',
  ]) {
    assert.deepEqual(run(s), [{ op: 'mergeTracks', tracks: [drums.id, bass.id], mode: 'clips' }], s)
  }
  assert.deepEqual(run('merge track 1 into track 3'), [
    { op: 'mergeTracks', tracks: [keys.id, drums.id], mode: 'clips' },
  ])
  assert.deepEqual(run('bounce Drums + Bass'), [
    { op: 'mergeTracks', tracks: [drums.id, bass.id], mode: 'audio' },
  ])
  assert.deepEqual(run('remove bass track'), [{ op: 'removeTrack', track: bass.id }])
  assert.deepEqual(run('delete the 2nd track'), run('2번 트랙 삭제'))
  assert.deepEqual(run('remove tracks 2 and 3'), [
    { op: 'removeTrack', track: bass.id },
    { op: 'removeTrack', track: keys.id },
  ])
  assert.deepEqual(run('remove EQ from bass'), [
    { op: 'removeEffect', track: bass.id, effect: bass.fx[0].id },
  ])
  assert.deepEqual(run('remove clip at bar 5'), [{ op: 'remove', clip: keys.clips[0].id }])
  assert.deepEqual(run('remove clip at bar 9'), [{ op: 'remove', clip: keys.clips[1].id }])
  assert.throws(() => run('remove clip at bar 17'))
  assert.deepEqual(run('move clip to bar 5'), [{ op: 'move', clip: keys.clips[0].id, bar: 5 }])
  ctx.project.tracks.push(makeChannel('Hats + FX', 'audio'))
  assert.equal(run('remove "Hats + FX"')[0].op, 'removeTrack')
  ctx.project.tracks.push(makeChannel('Bass', 'audio'))
  assert.equal(planCommand('remove bass track', ctx).kind, 'pick')
  assert.deepEqual(run('remove track 2'), [{ op: 'removeTrack', track: bass.id }])
})

test('unsupported, ambiguous, negated, or partially unknown requests never fall through to creation', () => {
  const { run, ctx } = setup()
  for (const text of [
    'dont delete drums',
    'never remove bass',
    'don’t merge drums and bass',
    'remove bass and cello',
    'remove bass and',
    'remove track and',
    'remove bass and track',
    'remove this clip and track',
    'remove and bass',
    'remove both tracks',
    'remove 1, , 3',
    'remove 1, 2,',
    'merge drums and bass and',
    '베이스랑 삭제해줘',
    'remove track 99',
    'remove bassoon',
    'remove bass drum',
    'erase unknown track',
    'remove all but drums',
    '베이스는 삭제하지 마',
    'delete Master',
    'merge bass and violin',
    'merge bass and master',
    'reverse keys',
    'remove vocals from bass',
    'unrecognized piano command',
    'move bass',
    'extract drums',
    'lower bass and create unknown',
    'set volume of xylophone to -3 dB',
    'remove reverb',
    'remove track zero',
    'make drums quieter and remove bass',
    'drums; unknown',
  ]) {
    assert.throws(() => run(text), text)
  }
  assert.throws(() => interpret('remove track', { project: fresh(), tick: 0 }))
  assert.throws(() => interpret('remove track', { ...ctx, track: 'master' }))
  assert.throws(() => run('[{"op":"renderedMerge","tracks":[]}]'))
  assert.deepEqual(run('[{"op":"tempo","bpm":125}]'), [{ op: 'tempo', bpm: 125 }])
})

test('generation is explicit and expressive edits keep the selected project intact', () => {
  const { project, run, bass, keys } = setup()
  for (const s of [
    'Add funky bass',
    'Generate funky drums',
    'create a new funky bass track',
    '펑키한 베이스 4마디 만들어줘',
  ]) {
    const [action] = run(s)
    assert(action.op === 'generate' && action.groove === 'funk', s)
    const result = apply(project, [action]).project
    assert.equal(result.tracks.length, 6)
    assert.deepEqual(result.tracks.slice(0, 5), project.tracks)
  }
  assert.equal(run('add track')[0].op, 'track')
  assert.equal(run('add bus')[0].op, 'bus')
  assert.deepEqual(
    run('make bass more funky'),
    bass.clips.map((c) => ({ op: 'groove', style: 'funk', clip: c.id })),
  )
  for (const text of [
    '베이스 더 펑키하게',
    'make bass funky',
    '베이스를 펑키하게 만들어줘',
    'bass funky',
    'more funky bass',
  ])
    assert.deepEqual(run(text), run('make bass more funky'), text)
  assert.deepEqual(run('bounce track 1 and track 2 as audio'), run('merge tracks 1, 2 as audio'))
  assert.deepEqual(run('make the drums hit harder'), run('give drums more punch'))
  assert.equal(run('드럼에 컴프레서 걸어줘')[0].op, 'effect')
  assert.deepEqual(
    run('make keys warmer'),
    keys.clips.map((c) => ({ op: 'tone', clip: c.id, mood: 'warm', amount: 70 })),
  )
  assert.deepEqual(
    run('make keys darker'),
    keys.clips.map((c) => ({ op: 'tone', clip: c.id, mood: 'dark' })),
  )
  assert.deepEqual(run('rename track 2 to Deep Bass'), [{ op: 'mix', track: bass.id, name: 'Deep Bass' }])
  assert.deepEqual(
    run('Mute Bass; Drums -6 dB').map((a) => a.op),
    ['mix', 'mix'],
  )
  assert.throws(() => run('remove bass; reverse drums'))
  assert.deepEqual(run('pan Lead 30% right'), [{ op: 'mix', track: project.tracks[3].id, pan: 0.3 }])
  assert.deepEqual(run('bass 3 db lower'), [{ op: 'mix', track: bass.id, db: bass.db - 3 }])
  assert.deepEqual(run('unmute drums'), [{ op: 'mix', track: project.tracks[0].id, mute: false }])
  assert.equal(run('duplicate track')[0].op, 'duplicateTrack')
  assert.equal(run('duplicate clip')[0].op, 'duplicate')
})

test('groove transforms existing notes, retaining pitches, IDs, timing bounds and clip lengths', () => {
  const { project } = setup()
  for (const t of project.tracks) {
    const c = t.clips[0]
    assert(c.type === 'pattern')
    const actions = interpret('more funckey', { project, track: t.id, clip: c.id, tick: c.tick })
    const result = apply(project, actions).project
    const track = result.tracks.find((other) => other.id === t.id)!
    const clip = track.clips[0]
    assert(clip.type === 'pattern')
    assert.equal(clip.id, c.id)
    assert.equal(clip.lengthTicks, c.lengthTicks)
    assert.equal(result.tracks.length, project.tracks.length)
    assert.deepEqual(track.clips.slice(1), t.clips.slice(1))
    for (const [i, n] of c.notes.entries()) {
      assert.equal(clip.notes[i].id, n.id)
      assert.equal(clip.notes[i].pitch, n.pitch)
    }
    assert(clip.notes.some((n, i) => n.velocity !== c.notes[i]?.velocity))
    assert(clip.notes.some((n, i) => n.tick !== c.notes[i]?.tick))
    assert(
      clip.notes.every(
        (n) => n.tick >= 0 && n.tick + n.lengthTicks <= c.lengthTicks && n.velocity > 0 && n.velocity <= 127,
      ),
    )
    assert.deepEqual(
      clip.notes.map(({ id: _, ...x }) => x),
      (apply(project, actions).project.tracks.find((o) => o.id === t.id)!.clips[0] as typeof c).notes.map(
        ({ id: _, ...x }) => x,
      ),
    )
  }
})

test('editable merges retain every source clip exactly once on separate visible rows', () => {
  const { project, bass, drums, run } = setup()
  const merged = apply(project, run('merge bass and drums'))
  assert.equal(merged.track, bass.id)
  assert.equal(merged.project.tracks.length, 4)
  const track = merged.project.tracks.find((t) => t.id === bass.id)!
  assert.deepEqual(track.fx, bass.fx)
  assert.deepEqual(
    track.clips,
    [...bass.clips, ...drums.clips].sort((a, b) => a.tick - b.tick),
  )
  const { rows, lines } = layoutClips(track.clips, project.bpm)
  assert.equal(rows, 2)
  assert.notEqual(lines.get(bass.clips[0].id), lines.get(drums.clips[0].id))
  assert.equal(project.tracks.length, 5)
  for (const ids of [
    [bass.id],
    [bass.id, bass.id],
    [bass.id, 'master'],
    [bass.id, 'missing'],
    [bass.id, project.buses[0].id],
  ]) {
    assert.throws(() => apply(project, [{ op: 'mergeTracks', tracks: ids }]))
  }
  const cloned = apply(project, run('duplicate track 2')).project
  assert.equal(cloned.tracks.length, 6)
  assert.notEqual(bass.clips[0].id, cloned.tracks[2].clips[0].id)
  validateProject(cloned)
})

test('stereo merge is prepared under the writer lock once, with preview, discard and undo', async () => {
  const { project, run } = setup()
  let renders = 0
  const s = new Session(project, {
    activate: async () => {},
    changed: () => {},
    report: () => {},
    renderMerge: async (p, ids) => {
      assert.equal(ids.length, 2)
      assert.equal(p.tracks.length, 5)
      renders++
      return { asset: { hash: '1'.repeat(64), frames: 24000, rendered: true }, tick: BAR }
    },
  })
  const actions = run('merge tracks 1 and 2 as audio')
  const req = s.request(actions)
  await assert.rejects(s.edit({ ...req, baseRevision: 1 }))
  await assert.rejects(s.edit(s.request([...actions, { op: 'tempo', bpm: 100 }])))
  assert.equal(renders, 0)
  const review = await s.edit(req, 'Print')
  assert((await s.edit(req, 'Print')).duplicate)
  assert.equal(renders, 1)
  assert.equal(s.current.tracks[0].clips[0].type, 'audio')
  assert.equal(s.current.tracks[0].clips[0].tick, BAR)
  assert.equal(s.confirmed.tracks.length, 5)
  await s.review(review.preview!, 'cancel')
  assert.deepEqual(s.current, project)
  const second = await s.edit(s.request(actions), 'Print')
  await s.review(second.preview!, 'commit')
  assert.equal(s.confirmed.tracks.length, 4)
  await s.history('undo')
  assert.deepEqual(s.current, project)
  assert.throws(() => publicEdits.parse([{ op: 'renderedMerge', tracks: [], asset: {} }]))
  s.dispose()
})

test('tuning a preview starts from the original and preserves the previous audition on failure', async () => {
  const { project, clip } = setup()
  const s = new Session(project, {
    activate: async (p) => {
      if (p.bpm === 201) throw new Error('Engine unavailable')
    },
    changed: () => {},
    report: assert.fail,
  })
  const original = await s.edit(
    s.request([{ op: 'groove', style: 'funk', clip: clip.id, amount: 95 }]),
    'Strong',
  )
  const first = s.current
  await assert.rejects(s.edit(s.request([{ op: 'tempo', bpm: 201 }]), 'Failure', original.preview))
  assert.equal(s.current, first)
  assert.equal(s.pending?.id, original.preview)
  const lighter = s.request([{ op: 'groove', style: 'funk', clip: clip.id, amount: 20 }])
  const next = await s.edit(lighter, 'Light', original.preview)
  assert.deepEqual(s.current, apply(project, lighter.actions).project)
  assert.equal(s.state().revision, 0)
  await assert.rejects(s.review(original.preview!, 'commit'))
  await assert.rejects(s.edit(s.request([{ op: 'tempo', bpm: 123 }]), 'Bad', original.preview))
  await s.review(next.preview!, 'commit')
  assert.equal(s.state().revision, 1)
  await s.history('undo')
  assert.deepEqual(s.current, project)
  assert(!s.state().canUndo)
  s.dispose()
})

test('selected-note feel edits leave every other note intact and retriggers release cleanly', () => {
  const { project, clip, ctx } = setup()
  const notes = [clip.notes[0].id]
  const change = interpret('Make selected notes funkier', { ...ctx, notes })
  assert.deepEqual(change, [{ op: 'groove', clip: clip.id, style: 'funk', notes }])
  const next = apply(project, change).project.tracks[2].clips[0]
  assert(next.type === 'pattern')
  assert.deepEqual(next.notes.slice(1, clip.notes.length), clip.notes.slice(1))
  for (const amount of [1, 25, 49, 50, 60, 80, 100]) {
    const shaped = apply(project, [{ op: 'groove', clip: clip.id, style: 'funk', amount }]).project.tracks[2]
      .clips[0]
    assert(shaped.type === 'pattern')
    const ends = new Map<number, number>()
    for (const n of [...shaped.notes].sort((a, b) => a.tick - b.tick)) {
      assert((ends.get(n.pitch) ?? 0) <= n.tick)
      ends.set(n.pitch, n.tick + n.lengthTicks)
    }
  }
})

test('track numbers stay distinct from musical values in mix and note instructions', () => {
  const { run, bass } = setup()
  assert.deepEqual(run('Pan track 2 left'), [{ op: 'mix', track: bass.id, pan: -1 }])
  assert.deepEqual(run('Pan track 2 40% right'), [{ op: 'mix', track: bass.id, pan: 0.4 }])
  assert.deepEqual(
    run('Change bass velocity to 110'),
    bass.clips.map((c) => ({ op: 'velocity', clip: c.id, value: 110 })),
  )
  assert.deepEqual(
    run('Transpose track 2 up 3 semitones'),
    bass.clips.map((c) => ({ op: 'transpose', clip: c.id, semitones: 3 })),
  )
  assert.deepEqual(
    run('Quantize track 2 to 1/16'),
    bass.clips.map((c) => ({ op: 'quantize', clip: c.id, grid: 240 })),
  )
  assert.deepEqual(run('Transpose down 3'), run('Transpose -3 semitones'))
  assert.throws(() => run('Set velocity to 194'))
})
test('navigation resolves track lists, note clips and bars separately from edits', () => {
  const { ctx, drums, bass, keys } = setup()
  assert.deepEqual(navigate('select tracks 1 and 2', ctx)?.tracks, [drums.id, bass.id])
  assert.equal(navigate('베이스만 자세히 보여줘', ctx)?.track, bass.id)
  assert.equal(navigate('show bass notes', ctx)?.clip, bass.clips[0].id)
  assert.equal(navigate('피아노 롤 열어줘', ctx)?.clip, keys.clips[0].id)
  assert.deepEqual(navigate('1~4마디 확대해줘', ctx)?.bars, [1, 4])
  assert.deepEqual(navigate('Zoom to bars 5 to 8', ctx)?.bars, [5, 8])
  assert.equal(navigate('make keys brighter', ctx), undefined)
  assert.throws(() => navigate('Zoom to bars 8 to 4', ctx))
})

test('more of the same tone adjusts only the targeted patterns and preserves the original audition for a no-op', async () => {
  const { project, keys, ctx, clip, run } = setup()
  const changes = run('Make it warmer')
  assert.deepEqual(changes, [{ op: 'tone', clip: clip.id, mood: 'warm', amount: 70 }])
  const warmer = apply(project, changes).project
  assert.deepEqual(warmer.tracks[2].clips[1], keys.clips[1])
  assert.deepEqual(interpret('조금 더 따뜻하게', { ...ctx, project: warmer }), [
    { ...changes[0], amount: 80 },
  ])
  assert.deepEqual(run('Make it warm 93%'), [{ ...changes[0], amount: 93 }])
  assert.throws(() => run('Make it warm 135%'))
  const session = new Session(project, { activate: async () => {}, changed: () => {}, report: assert.fail })
  const preview = await session.edit(session.request(changes), 'Warm')
  await assert.rejects(
    session.edit(session.request(run('Make it warm 50%')), 'Back', preview.preview),
    /No changes/,
  )
  assert.equal(session.pending?.id, preview.preview)
  assert.deepEqual(session.current, warmer)
  await session.review(preview.preview!, 'cancel')
  await assert.rejects(session.edit(session.request(run('96 BPM')), 'Same tempo'), /No changes/)
  assert.equal(session.state().canUndo, false)
  session.dispose()
})

test('Korean focus particles, explicit pairs and complete track lists keep the intended scope', () => {
  const { ctx, clip, bass, drums, keys, run } = setup()
  assert.deepEqual(run('베이스만 더 펑키하게 해줘'), run('Make Bass funkier'))
  assert.deepEqual(run('베이스 트랙만 삭제해줘'), run('Remove track 2'))
  assert.deepEqual(run('1번 트랙만 삭제해줘'), run('Remove track 1'))
  assert.deepEqual(run('조금만 더 펑키하게 해줘'), [
    { op: 'groove', style: 'funk', clip: clip.id, amount: 40 },
  ])
  const notes = [clip.notes[0].id]
  assert.deepEqual(interpret('선택한 노트만 더 펑키하게 해줘', { ...ctx, notes }), [
    { op: 'groove', style: 'funk', clip: clip.id, notes },
  ])
  assert.deepEqual(
    interpret('remove both tracks', { ...ctx, tracks: [keys.id, bass.id] }),
    run('remove tracks 3 and 2'),
  )
  assert.deepEqual(run('merge tracks 1, 2, and 3'), [
    { op: 'mergeTracks', tracks: [drums.id, bass.id, keys.id], mode: 'clips' },
  ])
  const named = makeChannel('낭만', 'keys')
  ctx.project.tracks.push(named)
  assert.deepEqual(run('낭만 트랙 삭제'), [{ op: 'removeTrack', track: named.id }])
  const number = makeChannel('2', 'audio')
  const label = makeChannel('Track 2', 'audio')
  ctx.project.tracks.push(number, label)
  assert.deepEqual(run('remove track 2'), [{ op: 'removeTrack', track: bass.id }])
  assert.deepEqual(run('remove 2'), [{ op: 'removeTrack', track: bass.id }])
  assert.deepEqual(run('remove "2"'), [{ op: 'removeTrack', track: number.id }])
  assert.deepEqual(run('remove "Track 2"'), [{ op: 'removeTrack', track: label.id }])
})
