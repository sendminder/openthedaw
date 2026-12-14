import { agentCommands } from './desktop-agents.mjs'
import { desktopCommands } from './desktop-commands.mjs'
import { _electron as electron } from 'playwright-core'
import { mkdtemp, cp, writeFile, mkdir, rm, readFile, stat, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, delimiter } from 'node:path'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const root = await mkdtemp(join(tmpdir(), 'otd-e2e-'))
const screenshots = resolve('.build/ui-tests')
await mkdir(screenshots, { recursive: true })
const tools = join(root, 'bin')
await mkdir(tools)
for (const agent of ['codex', 'claude']) {
  await writeFile(
    join(tools, agent),
    `#!/bin/sh
if [ "$1" = "exec" ] || [ "$1" = "--print" ]; then
  printf '%s\\n' "$@" > '${join(root, agent + '.plan-args')}'
  cat > '${join(root, agent + '.prompt')}'
  case "$(tail -n 1 '${join(root, agent + '.prompt')}')" in
    *Invalid*) echo '{"message":"Invalid","actions":[{"op":"importAudio","asset":"external"}]}' ;;
    *Cancel*) sleep 18 ;;
    *Clarify*) echo '{"message":"Choose a second track.","actions":[]}' ;;
    *Slow*) sleep 1; echo '{"message":"Late edit","actions":[{"op":"removeTrack","track":"t3"}]}' ;;
    *) echo '{"message":"Change the mix","actions":[{"op":"mix","track":"t2","db":-8},{"op":"effect","track":"t1","type":"eq","params":{"High":5}}]}' ;;
  esac
  exit 0
fi
echo 'OTD fixture ${agent}'
printf '%s\\n' "$@" > '${join(root, agent + '.args')}'
read -r reply
echo "$reply" > '${join(root, agent + '.reply')}'
read -r final
`,
    { mode: 0o755 },
  )
}
await cp('.build/OTD Test Gain.vst3', join(root, 'OTD Test Gain.vst3'), { recursive: true })
const app = await electron.launch({
  args: [resolve('.')],
  env: { ...process.env, OTD_TEST_ROOT: root, PATH: tools + delimiter + process.env.PATH },
  timeout: 20000,
})
const errors = []
let page
const client = new Client({ name: 'openthedaw-integration', version: '1.0.0' })
try {
  page = await app.firstWindow()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300))
  })
  page.setDefaultTimeout(9000)
  const l = (name) => page.locator(name)
  const click = (id) => l('#' + id).click()
  const state = () => page.evaluate(() => window.studio.state())
  const waitFor = (fn) => page.waitForFunction(fn)
  const shot = (name) => page.screenshot({ path: join(screenshots, name + '.png'), scale: 'css' })
  const waitForEdit = async (fn) => {
    const old = (await state()).revision
    await fn()
    return waitState((s) => s.revision > old, 'a new project revision')
  }
  const waitState = async (predicate, description) => {
    const start = Date.now()
    while (Date.now() - start < 9000) {
      const current = await state()
      if (predicate(current)) return current
      await page.waitForTimeout(20)
    }
    throw new Error('Timed out waiting for ' + description)
  }
  const drag = async (el, x, y) => {
    await el.scrollIntoViewIfNeeded()
    const box = await el.boundingBox()
    const px = box.x + box.width / 2,
      py = box.y + box.height / 2
    await page.mouse.move(px, py)
    await page.mouse.down()
    await page.mouse.move(px + x, py + y, { steps: 6 })
    await page.mouse.up()
  }
  await l('[data-vel]').first().waitFor()
  assert.equal(await l('.lane').count(), 5)
  assert.equal(await l('[data-note]').count(), 64)
  assert.equal(await l('[data-vel]').count(), 64)
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en')
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  const from = (s) => s.project.tracks[2].clips[0].notes
  const original = from(await state())
  const n = original[0]
  const note = (id) => l('[data-note="' + id + '"]')
  const bar = (id) => l('[data-vel="' + id + '"]')
  await shot('piano')
  await note(n.id).click()
  assert.equal(await l('#noteVelocity').inputValue(), String(n.velocity))
  const changed = from(await waitForEdit(() => drag(bar(n.id), 0, 12)))
  assert(changed[0].velocity < n.velocity)
  assert.deepEqual(changed.slice(1), original.slice(1))
  assert.deepEqual(from(await waitForEdit(() => click('undo'))), original)
  await note(n.id).click()
  await note(original[2].id).click({ modifiers: ['Shift'] })
  assert.equal(await l('.midi.chosen').count(), 2)
  await shot('group')
  const grouped = from(
    await waitForEdit(async () => {
      await l('#noteVelocity').fill('73')
      await l('#noteVelocity').press('Enter')
    }),
  )
  assert.deepEqual(
    grouped,
    original.map((note, i) => (i === 0 || i === 2 ? { ...note, velocity: 73 } : note)),
  )
  assert.equal(from(await waitForEdit(() => page.keyboard.press('Shift+BracketRight')))[0].velocity, 83)
  await waitForEdit(() => click('undo'))
  assert.deepEqual(from(await waitForEdit(() => click('undo'))), original)
  await page.keyboard.press('Escape')
  await note(n.id).click()
  const moved = from(await waitForEdit(() => drag(note(n.id), 17, -16)))
  assert.equal(moved[0].pitch, n.pitch + 1)
  assert.equal(moved[0].tick, n.tick + 240)
  const stretched = from(await waitForEdit(() => drag(note(n.id).locator('.resize'), 17, 0)))
  assert.equal(stretched[0].lengthTicks, n.lengthTicks + 240)
  await waitForEdit(() => click('undo'))
  await waitForEdit(() => click('undo'))
  const firstBox = await note(n.id).boundingBox()
  // Drag from the gap between chords across the first chord to select a rectangle.
  await page.mouse.move(firstBox.x + firstBox.width + 8, firstBox.y + 11)
  await page.mouse.down()
  await page.mouse.move(firstBox.x + 40, firstBox.y - 58, { steps: 5 })
  await page.mouse.up()
  assert((await l('.midi.chosen').count()) >= 2)
  await page.keyboard.press('Escape')
  await click('velocityRamp')
  await l('#rampFrom').fill('27')
  await l('#rampTo').fill('119')
  const ramp = from(await waitForEdit(() => click('applyRamp')))
  assert.equal(ramp[0].velocity, 27)
  assert.equal(ramp.at(-1).velocity, 119)
  assert.deepEqual(from(await waitForEdit(() => click('undo'))), original)
  await click('cycle')
  await l('#loopRegion').waitFor()
  await click('loop')
  await l('#loopRegion').waitFor({ state: 'hidden' })
  await click('metronome')
  await l('#metronome.active').waitFor()
  await click('metronome')
  await l('#metronome.active').waitFor({ state: 'detached' })
  console.log('✓ Marquee selection, velocity ramp, metronome and cycle range')
  console.log('✓ Velocity drag, grouped numeric entry, shortcuts, note move, resize and undo')
  await click('effectsTab')
  await l('.strip[data-id]').first().click()
  await shot('effects')
  assert.equal(await l('.device').count(), 3)
  const eq = () => l('[data-knob="Low"]').first()
  const adjusted = await waitForEdit(() => drag(eq(), 0, -18))
  assert(adjusted.project.tracks[0].fx[0].params.Low > 3)
  const back = await waitForEdit(() =>
    page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z'),
  )
  assert.equal(back.project.tracks[0].fx[0].params.Low, 3)
  await waitForEdit(() => click('power0'))
  assert.equal((await state()).project.tracks[0].fx[0].enabled, false)
  await waitForEdit(() => click('undo'))
  await click('newfx')
  await waitForEdit(() => click('fx-echo'))
  assert.equal(await l('.device').count(), 4)
  await waitForEdit(() => click('removeFx3'))
  await page.keyboard.press('Space')
  await waitFor(() => document.querySelector('#clock').textContent !== '00:00.000')
  const moving = await waitForEdit(() => drag(l('[data-volume]').first(), -23, 0))
  assert(moving.project.tracks[0].db < -3)
  await waitForEdit(() => click('undo'))
  await page.keyboard.press('Space')
  await click('home')
  await waitFor(() => document.querySelector('#clock').textContent === '00:00.000')
  console.log('✓ Transport and insert rack')
  await l('[data-ask]').first().click()
  await l('#apply').waitFor()
  assert.equal((await state()).project.tracks.length, 6)
  await shot('preview')
  await click('compare')
  await waitFor(() => document.querySelectorAll('.lane').length === 5)
  await waitForEdit(() => click('apply'))
  assert.equal((await state()).project.tracks.length, 6)
  await waitForEdit(() => click('undo'))
  await l('#prompt').fill('107 BPM')
  await l('#prompt').press('Enter')
  await l('#discard').waitFor()
  await click('discard')
  await l('#review').waitFor({ state: 'hidden' })
  assert.equal((await state()).project.bpm, 96)
  console.log('✓ Local assistant, A/B, commit and discard')

  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve('dist/mcp.cjs'), join(root, 'connection.json')],
    }),
  )
  const { tools: available } = await client.listTools()
  assert.equal(available.length, 10)
  const call = (name, args = {}) => client.callTool({ name, arguments: args })
  const rpc = async (name, args) => {
    const result = await call(name, args)
    assert(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  await desktopCommands({ page, click, state, waitState, waitForEdit, shot, rpc })
  if (process.platform !== 'win32')
    await agentCommands({ page, click, state, waitState, waitForEdit, shot, root })
  const info = await rpc('project_inspect')
  assert.equal(info.channels.length, 7)
  const clip = info.clips.find((c) => c.instrument === 'keys')
  const details = await rpc('project_inspect', { clip: clip.id })
  assert.equal(details.notes.length, 64)
  const proposal = {
    title: 'Piano dynamics',
    projectId: info.projectId,
    baseRevision: info.revision,
    requestId: crypto.randomUUID(),
    actions: [{ op: 'velocity', clip: clip.id, notes: [details.notes[0].id], value: 33 }],
    view: { panel: 'notes', bars: [1, 4] },
  }
  const preview = await rpc('edit_preview', proposal)
  assert(preview.previewId)
  assert((await rpc('edit_preview', proposal)).duplicate)
  await l('#piano').waitFor()
  assert.equal(from(await state())[0].velocity, 33)
  assert((await call('edit_commit', { previewId: preview.previewId })).isError)
  assert((await call('audio_preview', { toTick: 960 })).isError)
  await click('mode')
  await click('allowEdits')
  await waitFor(() => document.querySelector('#allowEdits.active'))
  await click('audioSharing')
  await waitFor(() => document.querySelector('#audioSharing.active'))
  await click('close')
  const committed = await rpc('edit_commit', { previewId: preview.previewId })
  const result = await call('audio_preview', { track: clip.track, toTick: 960 })
  assert.equal(result.content[1].type, 'audio')
  assert.equal(Buffer.from(result.content[1].data, 'base64').toString('ascii', 0, 4), 'RIFF')
  const analysis = await rpc('audio_analyze', { fromTick: 0, toTick: 3840 })
  assert.equal(analysis.frames, 120000)
  assert(analysis.peakDbFS <= 0 && analysis.peakDbFS > -60)
  await rpc('edit_undo', { projectId: info.projectId, baseRevision: committed.revision })
  assert.deepEqual(from(await state()), original)
  assert((await call('edit_preview', { ...proposal, requestId: crypto.randomUUID() })).isError)
  await rpc('view_focus', { panel: 'terminal', track: info.channels[0].id, bars: [1, 16] })
  await l('#launch').waitFor()
  console.log('✓ 10 MCP tools, revision conflicts, preview-only access, opt-in WAV and agent edits')
  if (process.platform !== 'win32') {
    assert.equal(await app.evaluate(() => process.env.PATH.split(':')[0]), tools)
    for (const name of ['codex', 'claude']) {
      await click(name)
      await click('launch')
      await page.waitForFunction(
        (name) =>
          document.querySelector('.terminal-view:not([hidden])')?.textContent.includes('OTD fixture ' + name),
        name,
      )
      const args = await readFile(join(root, name + '.args'), 'utf8')
      assert(args.includes('openthedaw') && args.includes('connection.json'))
      await l('.terminal-view:not([hidden]) .xterm-helper-textarea').focus()
      await page.keyboard.type('hello')
      await page.keyboard.press('Enter')
      for (let t = 0; t < 100; t++) {
        if (
          await stat(join(root, name + '.reply')).then(
            (s) => s.size > 0,
            () => false,
          )
        )
          break
        await page.waitForTimeout(20)
      }
      assert.equal((await readFile(join(root, name + '.reply'), 'utf8')).trim(), 'hello')
    }
    await click('codex')
    await click('stopCli')
    await l('#restart').waitFor()
    await click('claude')
    await click('stopCli')
    await l('#restart').waitFor()
    console.log('✓ Real PTY with mock Codex and Claude commands, session switching, typed input and stop')
  }
  await click('assistant')

  await click('project')
  await waitForEdit(() => click('new'))
  assert.equal((await state()).project.tracks.length, 0)
  assert(!(await state()).audioSharing && !(await state()).allowEdits)
  await click('emptyAdd')
  await click('emptyPattern')
  await l('#patternName').fill('Glass keys')
  await waitForEdit(() => click('createPattern'))
  await l('#piano').waitFor()
  assert.equal(await l('[data-note]').count(), 0)
  const grid = l('#keysScroll')
  const box = await grid.boundingBox()
  await waitForEdit(() => page.mouse.click(box.x + 66, box.y + box.height / 2))
  assert.equal(await l('[data-note]').count(), 1)
  await waitForEdit(async () => {
    await l('#noteVelocity').fill('111')
    await l('#noteVelocity').press('Enter')
  })
  const first = (s) => s.project.tracks[0]
  assert.equal(first(await state()).clips[0].notes[0].velocity, 111)
  await click('buses')
  await l('#busName').fill('Sound bus')
  await waitForEdit(() => click('createBus'))
  const bus = (await state()).project.buses[0]
  await l('.strip[data-id]').first().click()
  await click('settings')
  await l('#routing').selectOption(bus.id)
  await l('#pan').fill('-23')
  const routed = first(await waitForEdit(() => click('applyChannel')))
  assert.equal(routed.out, bus.id)
  assert.equal(routed.pan, -0.23)
  await click('vst')
  await click('register')
  await l('#insert0').waitFor()
  await waitForEdit(() => click('insert0'))
  assert.equal(first(await state()).fx[0].type, 'vst3')
  await click('parameters0')
  await l('[data-param]').first().fill('0.6')
  await waitForEdit(() => click('saveParams'))
  assert.equal(Object.values(first(await state()).fx[0].params)[0], 0.6)
  await click('export')
  await l('#format').selectOption('midi')
  await click('writeFile')
  await l('#modal').waitFor({ state: 'hidden' })
  assert.equal((await readFile(join(root, 'Saved.mid'))).toString('ascii', 0, 4), 'MThd')
  await click('export')
  await l('#source').selectOption(routed.id)
  await click('writeFile')
  await l('#modal').waitFor({ state: 'hidden' })
  assert.equal((await readFile(join(root, 'Saved.wav'))).toString('ascii', 0, 4), 'RIFF')
  await click('export')
  await l('#format').selectOption('stems')
  await l('#credit').fill('Test artist')
  await click('writeFile')
  await l('#modal').waitFor({ state: 'hidden' })
  const pack = JSON.parse(await readFile(join(root, 'Saved.otdstems', 'catalog.json'), 'utf8'))
  assert.equal(pack.stems[0].credit, 'Test artist')
  await copyFile(join(root, 'Saved.wav'), join(root, 'import.wav'))
  await waitForEdit(() => click('import'))
  assert.equal((await state()).project.tracks[1].clips[0].type, 'audio')
  await click('record')
  await waitFor(() => document.querySelector('#record.active'))
  await l('#recording').waitFor()
  await waitFor(() => document.querySelector('#inputDB').textContent.includes('-14.'))
  await page.waitForTimeout(140)
  const recorded = await waitForEdit(() => click('record'))
  assert(recorded.project.tracks[2].clips[0].asset.frames > 3000)
  await click('save')
  await waitState((s) => !s.dirty, 'save')
  const filePath = join(root, 'Saved.otdproject', 'project.json')
  const data = JSON.parse(await readFile(filePath, 'utf8'))
  assert(data.tracks[0].frozen)
  assert.equal(data.tracks[0].clips[0].notes[0].velocity, 111)
  await click('project')
  await waitForEdit(() => click('new'))
  await click('project')
  await waitForEdit(() => click('open'))
  const reopened = await state()
  assert.equal(reopened.project.tracks.length, 3)
  assert.equal(first(reopened).clips[0].notes[0].velocity, 111)
  assert.equal(first(reopened).out, bus.id)
  assert.equal(first(reopened).fx[0].type, 'vst3')
  assert.equal(reopened.warnings.length, 0)
  console.log('✓ New project, drawing, routing, VST3, MIDI, WAV, import, virtual recording, save and reopen')
  await click('project')
  await waitForEdit(() => click('loadDemo'))
  for (const [width, height] of [
    [1280, 800],
    [1040, 710],
    [940, 670],
  ]) {
    await app.evaluate(
      ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h),
      [width, height],
    )
    await page.waitForFunction((w) => window.innerWidth === w, width)
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    const overflow = await page.evaluate(() =>
      Array.from(document.querySelectorAll('header,.edittools,.racknav,.tabs'))
        .filter((x) => x.scrollWidth > x.clientWidth + 2)
        .map((x) => x.className + ' ' + x.scrollWidth + '/' + x.clientWidth),
    )
    await shot('window-' + width)
    assert.deepEqual(overflow, [])
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), true)
  }
  console.log('✓ Layout at 1280, 1040 and 940 px')

  // Additional integration flows.
  assert.deepEqual(errors, [])
} catch (error) {
  if (page && !page.isClosed()) {
    console.error(
      'UI diagnostics',
      errors,
      await page.locator('#toast, #modalError, .bubble').allTextContents(),
    )
    await page.screenshot({ path: join(screenshots, 'failure.png'), scale: 'css' })
  }
  throw error
} finally {
  await client.close()
  await app.close()
  await rm(root, { recursive: true, force: true })
}
