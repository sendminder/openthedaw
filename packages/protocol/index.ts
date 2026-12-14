import type { Changed } from '../model/edit'
import type { PublicEdit } from '../model/commands'
import type { PluginRef, Project, Instrument, Mood } from '../model/project'

export type EditRequest<T = PublicEdit> = {
  projectId: string
  baseRevision: number
  requestId: string
  actions: T[]
}
export type Proposal = {
  id: string
  title: string
  expiresAt: number
  audition: boolean
  summary: string[]
}
export type Focus = Pick<Changed, 'track' | 'clip' | 'note'>
export type EditorSelection = {
  projectId: string
  revision: number
  preview?: string
  track: string
  tracks: string[]
  clip?: string
  notes: string[]
  noteCount: number
}
export type SessionState = {
  revision: number
  project: Project
  canUndo: boolean
  canRedo: boolean
  dirty: boolean
  preview?: Proposal
  focus: Focus
}
export type View = {
  tracks?: string[]
  track?: string
  clip?: string
  bars?: [number, number]
  panel?: 'effects' | 'notes' | 'assistant' | 'terminal'
}
export type Plugin = PluginRef & { controls: { id: string; name: string; value: number; unit: string }[] }
export type Meter = {
  frame: number
  playing: boolean
  loop: boolean
  cycleStart: number
  cycleEnd: number
  click: boolean
  clickPeak: number
  inputPeak: number
  recording: boolean
  peak: number
  dropouts: number
}
export type Device = {
  name: string
  rate: number
  buffer: number
  connected: boolean
  outputs: string[]
  inputs: string[]
  input: string
}
export type Analysis = {
  peakDbFS: number
  rmsDbFS: number
  clippedSamples: number
  frames: number
  seconds: number
  rate: number
}
export type DesktopState = SessionState & {
  location?: string
  waves: Record<string, number[]>
  plugins: Plugin[]
  warnings: string[]
  device: Device
  recovering: boolean
  audioSharing: boolean
  allowEdits: boolean
}
export type Agent = 'codex' | 'claude'
export type AgentRequest = {
  agent: Agent
  text: string
  requestId: string
  selection: EditorSelection
}
export type AgentResult = { message: string; actions: PublicEdit[] }
export type TerminalMessage = { agent: Agent; data?: string; exit?: number }
export type CatalogEntry = {
  id: string
  name: string
  credit: string
  license: string
  bpm?: number
  key?: string
  mood?: string
}
export type ExportOptions = {
  format: 'wav' | 'midi' | 'stems'
  track?: string
  tail?: number
  credit?: string
  license?: string
}

/** The only operations that cross from the sandboxed editor into Main. */
export interface Studio {
  state(): Promise<DesktopState>
  setSelection(selection: EditorSelection): Promise<void>
  plan(request: AgentRequest): Promise<AgentResult>
  cancelPlan(id: string): Promise<void>
  edit(request: EditRequest): Promise<void>
  previewGain(projectId: string, revision: number, track: string, value: number): Promise<void>
  propose(request: EditRequest, title: string, replacePreview?: string): Promise<void>
  review(id: string, decision: 'commit' | 'cancel' | 'toggle'): Promise<void>
  history(direction: 'undo' | 'redo'): Promise<void>
  transport(
    action: 'play' | 'pause' | 'home' | 'seek' | 'loop' | 'cycle' | 'click',
    frame?: number,
    end?: number,
  ): Promise<void>
  project(action: 'new' | 'demo' | 'save' | 'saveAs' | 'open' | 'recover'): Promise<boolean>
  importFiles(tick: number, files?: File[]): Promise<void>
  export(options: ExportOptions): Promise<boolean>
  analyze(track?: string): Promise<Analysis>
  record(): Promise<void>
  audition(
    instrument: Instrument,
    mood: Mood,
    pitch: number,
    velocity: number,
    toneAmount?: number,
  ): Promise<void>
  device(output: string, input: string, buffer: number): Promise<void>
  registerPlugin(): Promise<void>
  insertPlugin(key: string, track: string): Promise<void>
  catalog(url: string): Promise<CatalogEntry[]>
  download(id: string, tick: number): Promise<void>
  consent(scope: 'audio' | 'edit', enable: boolean): Promise<void>
  shellStart(agent: Agent, cols: number, rows: number): Promise<void>
  shellInput(agent: Agent, data: string): void
  shellResize(agent: Agent, cols: number, rows: number): void
  shellStop(agent: Agent): void
  onState(fn: (s: DesktopState) => void): () => void
  onView(fn: (v: View) => void): () => void
  onMeter(fn: (v: Meter) => void): () => void
  onShell(fn: (v: TerminalMessage) => void): () => void
  onNotice(fn: (text: string) => void): () => void
}
export type RequestName = {
  [K in keyof Studio]: ReturnType<Studio[K]> extends Promise<unknown> ? K : never
}[keyof Studio]
export type RequestHandlers = Omit<Pick<Studio, RequestName>, 'importFiles'> & {
  importFiles(tick: number, paths?: string[]): Promise<void>
}
