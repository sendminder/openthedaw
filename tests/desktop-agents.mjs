import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

export async function agentCommands({ page, click, state, waitState, waitForEdit, shot, root }) {
  const l = (selector) => page.locator(selector)
  const prompt = l('#prompt')
  const ask = async (text) => {
    await prompt.fill(text)
    await prompt.press('Enter')
  }
  const done = () => l('#submit:enabled').waitFor()
  const latest = () => l('.bubble').last().innerText()
  const original = (await state()).project
  const choose = async (mode) => {
    await click('mode')
    await click('engine-' + mode)
    await l('#modal').waitFor({ state: 'hidden' })
  }
  assert.equal(await l('#modeName').textContent(), 'Local commands')
  await ask('Reverse the middle eight bars of the lead')
  await done()
  await l('.bubble').last().locator('.retry-command').click()
  await shot('engines')
  await click('engine-codex')
  assert.equal(await prompt.inputValue(), 'Reverse the middle eight bars of the lead')
  assert(!(await stat(join(root, 'codex.prompt')).catch(() => undefined)))
  for (const agent of ['codex', 'claude']) {
    if (agent === 'claude') await choose(agent)
    await ask('Let the drums cut through, leave space for vocals')
    await done()
    const s = await waitState((s) => !!s.preview, 'a validated agent plan')
    assert.equal(s.project.tracks[0].fx[0].params.High, 5)
    assert.equal(s.project.tracks[1].db, -8)
    assert.equal(s.project.tracks.length, original.tracks.length)
    assert.equal(s.revision, (await state()).revision)
    const args = await readFile(join(root, agent + '.plan-args'), 'utf8')
    const context = await readFile(join(root, agent + '.prompt'), 'utf8')
    assert(!args.includes('Let the drums') && !args.includes('connection.json'))
    assert(args.includes(agent === 'codex' ? 'read-only' : '--strict-mcp-config'))
    assert(context.includes('Let the drums') && context.includes('"t2"'))
    assert(
      !context.includes(root) && !context.includes(original.id) && !context.includes(original.tracks[0].id),
    )
    await click('chatDiscard')
    await l('#chatReview').waitFor({ state: 'hidden' })
    assert.deepEqual((await state()).project, original)
  }
  await ask('Invalid plan')
  await done()
  assert((await latest()).includes('invalid edit'))
  assert(!(await state()).preview)
  await ask('Clarify my goal')
  await done()
  assert((await latest()).includes('Choose a second track.'))
  assert(!(await state()).preview)
  await ask('Cancel this request')
  await click('stopPlanning')
  await done()
  assert((await latest()).includes('cancelled'))
  assert(!(await state()).preview)
  await ask('Slow request')
  await l('#stopPlanning').waitFor()
  await waitForEdit(() => l('.strip[data-id]').first().locator('[data-flag="mute"]').click())
  await done()
  assert((await latest()).includes('project changed'))
  assert(!(await state()).preview)
  assert.deepEqual((await waitForEdit(() => click('undo'))).project, original)
  await choose('local')
  assert(await l('#agentInfo').isHidden())
  console.log(
    '✓ Opt-in Codex and Claude planner fixtures, limited payload, stale revision, cancellation and invalid response',
  )
}
