import assert from 'node:assert/strict'

// Run through the same composer and review controls a musician uses. Keep
// the fixture project unchanged for the remaining workstation checks.
export async function desktopCommands({ page, click, state, waitState, waitForEdit, shot, rpc }) {
  const l = (selector) => page.locator(selector)
  const ask = async (text) => {
    await l('#prompt').fill(text)
    await l('#prompt').press('Enter')
    await l('#submit:enabled').waitFor()
  }
  const review = async () => {
    await l('#chatReview').waitFor()
    return waitState((s) => s.preview?.audition, 'an audible preview')
  }
  const discard = async () => {
    await click('chatDiscard')
    await l('#chatReview').waitFor({ state: 'hidden' })
  }
  const original = (await state()).project
  const [drums, bass, keys] = original.tracks
  const piano = keys.clips[0]
  const clip = (id) => l('[data-clip="' + id + '"]')
  const row = (id) => l('.strip[data-id="' + id + '"]')
  await clip(piano.id).dblclick()
  await l('#piano').waitFor()
  await ask('more funckey')
  const funk = await review()
  assert.equal(funk.project.tracks.length, original.tracks.length)
  assert.notDeepEqual(funk.project.tracks[2].clips[0].notes, piano.notes)
  assert.deepEqual(funk.project.tracks[2].clips[1], keys.clips[1])
  assert((await l('#previewLabel').textContent()).includes('Funk'))
  assert.equal(await l('[data-note]').count(), funk.project.tracks[2].clips[0].notes.length)
  await shot('funk')
  const amount = async (value, previous) => {
    await l('#grooveAmount').evaluate((el, value) => {
      el.value = String(value)
      el.dispatchEvent(new Event('input'))
      el.dispatchEvent(new Event('change'))
    }, value)
    const changed = await waitState((s) => s.preview && s.preview.id !== previous, 'a new strength')
    await l('#submit:enabled').waitFor()
    return changed
  }
  const lighter = await amount(25, funk.preview.id)
  assert.equal(lighter.project.tracks[2].clips[0].notes.length, piano.notes.length)
  const back = await amount(80, lighter.preview.id)
  const events = (state) => state.project.tracks[2].clips[0].notes.map(({ id, ...value }) => value)
  assert.deepEqual(events(back), events(funk))
  assert.equal(back.revision, funk.revision)
  await click('chatListen')
  await page.waitForFunction(() => document.querySelector('#clock').textContent !== '00:00.000')
  await click('play')
  await click('home')
  await click('chatCompare')
  assert.deepEqual((await waitState((s) => s.preview && !s.preview.audition, 'A')).project, original)
  await click('chatCompare')
  assert.deepEqual((await review()).project, back.project)
  await ask('remove trak')
  await l('#nextHint').waitFor()
  assert.equal(await l('#prompt').inputValue(), 'remove trak')
  await click('chatDiscard')
  const removed = await waitState(
    (s) => s.preview && s.project.tracks.length === 4,
    'remove the current track',
  )
  assert.equal(removed.preview.title, 'Remove Keys')
  assert(!removed.project.tracks.some((t) => t.id === keys.id))
  await shot('remove')
  await discard()
  assert.deepEqual((await state()).project, original)
  assert.equal(await l('.clip.focus').getAttribute('data-clip'), piano.id)
  await ask('remove trak')
  await review()
  await waitForEdit(() => click('chatApply'))
  assert.equal((await state()).project.tracks.length, 4)
  assert.deepEqual((await waitForEdit(() => ask('undo'))).project, original)
  console.log(
    '✓ Typed “more funckey” and “remove trak”, listen, compare, queued edits, discard, apply and undo',
  )

  await ask('Make Bass warmer')
  const warm = await review()
  assert.equal(warm.project.tracks[1].clips[0].toneAmount, 70)
  assert.equal(await l('#grooveAmount').getAttribute('aria-label'), 'Tone strength')
  assert.equal((await amount(95, warm.preview.id)).project.tracks[1].clips[0].toneAmount, 95)
  await discard()
  await ask(original.bpm + ' BPM')
  assert(!(await state()).preview)
  assert((await l('.bubble').last().innerText()).includes('No changes'))
  assert.deepEqual((await state()).project, original)
  await row(drums.id).locator('strong').click()
  await ask('merge trak')
  await l('.picker').waitFor()
  assert(!(await state()).preview)
  assert.equal(await l('.picker input:checked').count(), 1)
  assert(await l('[data-preview]').isDisabled())
  await l('.pick-row').nth(1).click()
  await l('.pick-title').fill('Rhythm section')
  await shot('picker')
  await l('[data-preview]').click()
  const merged = await review()
  assert.equal(merged.project.tracks.length, 4)
  const target = merged.project.tracks[0]
  assert.equal(target.name, 'Rhythm section')
  assert.equal(target.clips.length, drums.clips.length + bass.clips.length)
  const a = await clip(drums.clips[0].id).boundingBox()
  const b = await clip(bass.clips[0].id).boundingBox()
  assert(a.y + a.height <= b.y || b.y + b.height <= a.y)
  await shot('merge')
  await l('.switch-mode').click()
  const stereo = await waitState((s) => s.preview && s.project.tracks[0].kind === 'audio', 'stereo render')
  assert.equal(stereo.project.tracks[0].name, 'Rhythm section')
  assert.equal(stereo.project.tracks[0].clips.length, 1)
  assert.equal(stereo.project.tracks[0].clips[0].asset.rendered, true)
  await l('#submit:enabled').waitFor()
  await shot('stereo')
  await waitForEdit(() => click('chatApply'))
  await ask('more funckey')
  const pocket = await review()
  assert.equal(pocket.project.tracks[0].fx[0].type, 'pocket')
  assert.equal(pocket.project.tracks.length, 4)
  await l('[data-knob="Swing"]').waitFor()
  assert.equal((await amount(32, pocket.preview.id)).project.tracks[0].fx[0].params.Depth, 32)
  await discard()
  assert.deepEqual((await waitForEdit(() => click('undo'))).project, original)
  await ask('merge trak')
  await l('.picker').waitFor()
  await ask('1 and 2')
  assert.equal((await review()).project.tracks.length, 4)
  await discard()
  await row(drums.id).locator('strong').click()
  await row(bass.id)
    .locator('strong')
    .click({ modifiers: ['Shift'] })
  assert.equal(await l('.strip.selected').count(), 2)
  await ask('merge trak')
  assert.equal((await review()).project.tracks.length, 4)
  await discard()
  assert.equal(await l('.strip.selected').count(), 2)
  await click('merge')
  await l('.picker').waitFor()
  assert.equal(await l('.picker input:checked').count(), 2)
  await l('[data-cancel]').click()
  await row(keys.id).locator('strong').click()
  for (const phrase of ['remove vocals', 'remove bass and']) {
    await ask(phrase)
    await l('.picker').waitFor()
    assert.equal(await l('.picker input:checked').count(), 0)
    assert(!(await state()).preview)
    await l('[data-cancel]').click()
  }
  await ask('베이스만 더 펑키하게 해줘')
  const bassGroove = (await review()).project
  assert.notDeepEqual(bassGroove.tracks[1].clips, bass.clips)
  assert.deepEqual(
    bassGroove.tracks.filter((t) => t.id !== bass.id),
    original.tracks.filter((t) => t.id !== bass.id),
  )
  await discard()
  await ask('reverse bass')
  assert(!(await state()).preview)
  assert.deepEqual((await state()).project, original)
  await ask('드럼이랑 베이스 합쳐줘')
  assert.equal((await review()).project.tracks.length, 4)
  await discard()
  console.log(
    '✓ Typed “merge trak”, picker, stacked clips, stereo merge, Pocket, follow-up targets, range selection and Korean',
  )

  await clip(piano.id).dblclick()
  await l('#piano').waitFor()
  await l('[data-note="' + piano.notes[0].id + '"]').click()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  const info = await rpc('project_inspect')
  assert.equal(info.selection.track, keys.id)
  assert.equal(info.selection.clip, piano.id)
  assert.deepEqual(info.selection.notes, [piano.notes[0].id])
  assert.equal(info.channels[2].number, 3)
  await ask('remove selected notes')
  const popped = await review()
  assert.equal(popped.project.tracks[2].clips[0].notes.length, piano.notes.length - 1)
  await discard()
  for (const action of [
    { op: 'groove', clip: piano.id, style: 'funk', amount: 66 },
    { op: 'mergeTracks', tracks: [drums.id, bass.id], mode: 'audio' },
    { op: 'removeTrack', track: bass.id },
  ]) {
    const proposal = await rpc('edit_preview', {
      title: 'Preview ' + action.op,
      projectId: info.projectId,
      baseRevision: info.revision,
      requestId: crypto.randomUUID(),
      actions: [action],
    })
    assert(proposal.requiresApproval)
    const preview = await review()
    assert.notDeepEqual(preview.project, original)
    await rpc('edit_cancel', { previewId: proposal.previewId })
    await l('#chatReview').waitFor({ state: 'hidden' })
    assert.deepEqual((await state()).project, original)
  }
  console.log('✓ MCP selection, groove, rendered merge and remove previews with local approvals')
  await page.keyboard.press('Escape')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  assert(await l('#prompt').evaluate((el) => el === document.activeElement))
  await ask('Show Bass notes')
  assert.equal(await l('#patternChoice').inputValue(), bass.clips[0].id)
  await l('#prompt').press('ArrowUp')
  assert.equal(await l('#prompt').inputValue(), 'Show Bass notes')
  await ask('Select tracks 1 and 2')
  assert.equal(await l('.strip.selected').count(), 2)
  await ask('Zoom to bars 1–4')
  assert(await l('#arrange').evaluate((el) => el.scrollWidth > el.parentElement.clientWidth * 2))
  assert.equal((await state()).revision, info.revision)
  await rpc('view_focus', { tracks: [drums.id, keys.id], bars: [1, 16] })
  await row(keys.id).locator('strong').waitFor()
  await l('.strip.selected[data-id="' + keys.id + '"]').waitFor()
  assert.equal(await l('.strip.selected').count(), 2)
  await ask('Show Keys notes')
  assert.deepEqual((await state()).project, original)
  console.log('✓ Focus shortcuts, track selection, zoom and piano roll without changing the song')
}
