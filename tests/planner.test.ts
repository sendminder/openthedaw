import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../packages/model/edit'
import { demo } from '../packages/model/demo'
import { snapshot, parsePlan, promptFor } from '../apps/desktop/main/planner/context'
import { argumentsFor } from '../apps/desktop/main/planner/runner'
import { validSelection } from '../apps/desktop/main/selection'
import type { EditorSelection, SessionState } from '../packages/protocol'

test('a planner sees ephemeral IDs, limited note data and no audio, paths or plug-in state', () => {
  const project = demo()
  const t = project.tracks[2]
  const c = t.clips[0]
  assert(c.type === 'pattern')
  t.fx.push({
    type: 'vst3',
    id: 'secret-device',
    plugin: { key: 'e'.repeat(64), vendor: 'Private vendor', name: 'Foo', version: '3.2' },
    state: 'b'.repeat(64),
    params: {},
    enabled: true,
  })
  const view: EditorSelection = {
    projectId: project.id,
    revision: 0,
    track: t.id,
    tracks: [t.id],
    clip: c.id,
    notes: [c.notes[4].id],
    noteCount: 1,
  }
  const state: SessionState = {
    project,
    focus: {},
    revision: 0,
    dirty: false,
    canUndo: false,
    canRedo: false,
  }
  assert(validSelection(view, state))
  assert(!validSelection({ ...view, track: project.tracks[0].id }, state))
  assert(!validSelection({ ...view, revision: 3 }, state))
  assert(!validSelection({ ...view, notes: ['invalid'] }, state))
  const model = snapshot(project, view, 120)
  const prompt = promptFor(model, 'play „quotes“')
  for (const field of [
    'Private vendor',
    'secret-device',
    'b'.repeat(64),
    'e'.repeat(64),
    t.id,
    project.id,
    c.id,
    c.label,
  ])
    assert(!prompt.includes(field))
  assert.equal(model.data.clipNotes.length, 1)
  assert.equal(model.data.clipNotes[0].id, 'n1')
  const parsed = parsePlan(
    JSON.stringify({
      message: 'Accent',
      actions: [{ op: 'velocity', clip: model.data.selection.clip, notes: ['n1'], value: 101 }],
    }),
    model,
  )
  const changed = apply(project, parsed.actions).project.tracks[2].clips[0]
  assert(changed.type === 'pattern')
  assert.equal(changed.notes[4].velocity, 101)
  const answer = parsePlan('{"message":"Merge","actions":[{"op":"mergeTracks","tracks":["t2","t3"]}]}', model)
  assert.deepEqual(answer.actions, [{ op: 'mergeTracks', tracks: [project.tracks[1].id, t.id] }])
  for (const raw of [
    'null',
    'typo',
    '{"message":"","actions":[]}',
    '{"message":"x","actions":[{"op":"removeTrack","track":"t83"}]}',
    '{"message":"x","actions":[{"op":"importAudio","path":"invalid"}]}',
    '{"message":"x","actions":[{"op":"shell"}]}',
  ])
    assert.throws(() => parsePlan(raw, model))
})

test('the CLI planner has no MCP attachment or interactive shell enabled', () => {
  const codex = argumentsFor('codex'),
    claude = argumentsFor('claude')
  assert.equal(codex.at(-1), '-')
  assert(
    codex.includes('--ephemeral') && codex.includes('read-only') && codex.includes('--ignore-user-config'),
  )
  assert.equal(codex[codex.indexOf('shell_tool') - 1], '--disable')
  assert.equal(claude[claude.indexOf('--tools') + 1], '')
  assert(claude.includes('--strict-mcp-config') && claude.includes('--no-session-persistence'))
  assert(![...codex, ...claude].join(' ').includes('connection.json'))
})
