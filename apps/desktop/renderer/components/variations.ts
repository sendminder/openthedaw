import type { PublicEdit } from '../../../../packages/model/commands'

/** Each variation replaces a single uncommitted branch. Never stack strength
 * changes on notes that have already been swung or accented. */
export function variationControls(
  host: HTMLElement,
  edits: PublicEdit[],
  revise: (edits: PublicEdit[]) => Promise<void>,
) {
  const first = edits[0]
  const section = document.createElement('div')
  section.className = 'variations'
  if (first.op === 'mergeTracks' && edits.length === 1) {
    const toggle = document.createElement('button')
    toggle.className = 'outline switch-mode'
    toggle.textContent = first.mode === 'audio' ? 'Preview editable clips' : 'Preview stereo audio'
    toggle.onclick = () => revise([{ ...first, mode: first.mode === 'audio' ? 'clips' : 'audio' }])
    section.append(toggle)
  } else {
    const notes =
      first.op === 'groove' &&
      edits.every((a) => a.op === 'groove' && a.style === first.style && a.amount === first.amount)
    const gate =
      first.op === 'effect' &&
      first.type === 'pocket' &&
      edits.every((a) => a.op === 'effect' && a.type === 'pocket' && a.params?.Depth === first.params?.Depth)
    const tone =
      first.op === 'tone' &&
      edits.every((a) => a.op === 'tone' && a.mood === first.mood && a.amount === first.amount)
    if (!notes && !gate && !tone) return
    const initial =
      first.op === 'groove'
        ? (first.amount ?? 80)
        : first.op === 'tone'
          ? (first.amount ?? 50)
          : (first.params?.Depth ?? 54)
    const label = notes ? 'Groove strength' : tone ? 'Tone strength' : 'Gate depth'
    section.innerHTML = `<label class="strength">${label}<output>${initial}%</output>
      <input id="grooveAmount" type="range" min="${gate ? 0 : 1}" max="100" step="1" value="${initial}" aria-label="${label}"></label>`
    const range = section.querySelector('input')!
    const update = () => {
      section.querySelector('output')!.textContent = range.value + '%'
      range.style.setProperty('--v', range.value + '%')
    }
    range.oninput = update
    range.onchange = async () => {
      const amount = range.valueAsNumber
      if (amount === initial) return
      range.disabled = true
      try {
        await revise(
          edits.map((a) =>
            a.op === 'groove' || a.op === 'tone'
              ? { ...a, amount }
              : a.op === 'effect'
                ? { ...a, params: { ...a.params, Depth: amount } }
                : a,
          ),
        )
      } finally {
        // A successful replacement mounts a fresh control. A failed edit
        // keeps the earlier audition and its exact value.
        if (range.isConnected) {
          range.disabled = false
          range.value = String(initial)
          update()
        }
      }
    }
    update()
  }
  host.append(section)
}
