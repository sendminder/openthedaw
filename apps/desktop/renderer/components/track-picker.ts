import type { Picker } from '../../../../packages/model/intent'
import type { PublicEdit } from '../../../../packages/model/commands'
import type { Project } from '../../../../packages/model/project'
import { mergedName } from '../../../../packages/model/tracks'
import { escape, icon, palette } from '../ui'

/** A clarification is local to this conversation and bound to the project
 * revision that supplied its checkboxes. It never changes the timeline. */
export function trackPicker(
  p: Project,
  choice: Picker,
  host: HTMLElement,
  submit: (edits: PublicEdit[]) => void,
  cancel: () => void,
) {
  const merge = choice.op === 'mergeTracks'
  const minimum = merge ? 2 : 1
  const keys = new Set(choice.tracks)
  const rows = p.tracks.map((t, i) => {
    const [color, glyph] = palette[t.kind]
    return `<label class="pick-row" style="--c:${color}">
        <input type="checkbox" value="${t.id}" ${keys.has(t.id) ? 'checked' : ''} />
        <span class="pick-number">${i + 1}</span>${icon(glyph, 15)}<span class="pick-name">${escape(t.name)}</span>
        ${icon('Check', 15)}</label>`
  })
  host.classList.add('picker')
  host.innerHTML = `<div class="line pick-heading">${icon(merge ? 'Merge' : 'Trash2', 15)}
    <strong>${merge ? 'Merge tracks' : 'Remove tracks'}</strong><div class="spacer"></div>
    <button data-cancel title="Close" aria-label="Cancel selection">${icon('X', 14)}</button></div>
    <p>${escape(choice.message)}</p>
    <div class="pick-list">${rows.join('')}</div>
    ${
      merge
        ? `<div class="pick-mode"><button data-mode="clips">Keep clips</button><button data-mode="audio">Stereo audio</button></div>
    <input class="pick-title" maxlength="128" aria-label="Merged track name" placeholder="Merged track name">`
        : ''
    }
    <p class="pick-detail"></p>
    <button data-preview class="primary">${icon('Play', 14)}<span></span></button>`
  const modeButtons = host.querySelectorAll<HTMLButtonElement>('[data-mode]')
  const title = host.querySelector<HTMLInputElement>('.pick-title')
  const preview = host.querySelector<HTMLButtonElement>('[data-preview]')!
  let mode = choice.mode ?? 'clips'
  function draw() {
    const tracks = [...keys].map((id) => p.tracks.find((t) => t.id === id)!)
    const dest = tracks[0]
    const different = tracks.some((t) => t.out !== dest.out)
    preview.disabled = keys.size < minimum
    preview.querySelector('span')!.textContent = merge ? 'Preview merge' : 'Preview removal'
    const n = keys.size
    if (title) title.placeholder = n > 1 ? mergedName(tracks) : 'Merged track name'
    for (const button of modeButtons)
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode))
    host.querySelector('.pick-detail')!.textContent = !merge
      ? n
        ? 'Remove ' + n + ' track' + (n === 1 ? '' : 's') + ' and their clips. You can undo this.'
        : 'Choose the tracks you want to remove.'
      : mode === 'clips'
        ? 'Keep notes editable. All clips use ' +
          (dest ? dest.name + '’s' : 'the first track’s') +
          ' mix and effects.'
        : 'Print all selected tracks with their volume, pan and effects, ignoring mute and solo. ' +
          (different ? 'Different routes go to Master.' : 'Keep the shared output.')
  }
  for (const button of modeButtons)
    button.onclick = () => {
      mode = button.dataset.mode === 'audio' ? 'audio' : 'clips'
      draw()
    }
  for (const input of host.querySelectorAll<HTMLInputElement>('[type="checkbox"]'))
    input.onchange = () => {
      if (input.checked) keys.add(input.value)
      else keys.delete(input.value)
      draw()
    }
  host.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick = cancel
  preview.onclick = () => {
    if (keys.size < minimum) return
    const tracks = [...keys]
    const name = title?.value.trim()
    submit(
      merge
        ? [{ op: 'mergeTracks', tracks, mode, ...(name ? { name } : {}) }]
        : tracks.map((track) => ({ op: 'removeTrack', track })),
    )
  }
  if (title)
    title.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) preview.click()
    }
  draw()
}
