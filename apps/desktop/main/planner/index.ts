import { z } from 'zod'
import { identifier, tickAt } from '../../../../packages/model/project'
import type { Session } from '../../../../packages/session/session'
import type { AudioHost } from '../native/audio'
import { selectionSchema, validSelection } from '../selection'
import { parsePlan, promptFor, snapshot } from './context'
import { requestPlan } from './runner'

const request = z.strictObject({
  agent: z.enum(['codex', 'claude']),
  text: z.string().trim().min(1).max(2400),
  requestId: identifier,
  selection: selectionSchema,
})

export class Planner {
  private job?: { id: string; controller: AbortController }
  constructor(
    private session: Session,
    private audio: AudioHost,
  ) {}
  cancel(id?: string) {
    if (this.job && (id === undefined || this.job.id === id)) this.job.controller.abort()
  }
  async plan(raw: unknown) {
    const { agent, text, requestId, selection } = request.parse(raw)
    const state = this.session.state()
    if (this.job) throw new Error('Wait for the open request or cancel it first.')
    if (state.preview || this.audio.recording || !validSelection(selection, state))
      throw new Error('The project or selection changed. Refresh your selection and try again.')
    const source = snapshot(state.project, selection, tickAt(this.audio.meter.frame, state.project.bpm))
    const controller = new AbortController()
    this.job = { id: requestId, controller }
    try {
      const answer = await requestPlan(agent, promptFor(source, text), controller.signal)
      if (controller.signal.aborted) throw new Error('Planning cancelled.')
      if (
        this.audio.recording ||
        this.session.pending ||
        this.session.confirmed !== state.project ||
        this.session.state().revision !== state.revision
      )
        throw new Error('The project changed while planning. No edit was made.')
      try {
        return parsePlan(answer, source)
      } catch {
        throw new Error(
          'The agent returned an invalid edit. No change was made. Try a more specific request.',
        )
      }
    } finally {
      this.job = undefined
    }
  }
}
