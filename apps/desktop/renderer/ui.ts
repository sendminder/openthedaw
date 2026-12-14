import {
  AudioLines,
  ChevronDown,
  ChevronRight,
  Music2,
  Merge,
  Undo2,
  Redo2,
  Save,
  FolderOpen,
  FilePlus2,
  Import,
  Download,
  SkipBack,
  Play,
  Pause,
  Square,
  Repeat,
  Repeat1,
  Circle,
  Plus,
  MousePointer2,
  Scissors,
  Copy,
  Trash2,
  Magnet,
  Minus,
  ZoomIn,
  ZoomOut,
  CloudDownload,
  SlidersHorizontal,
  Piano,
  Drum,
  Guitar,
  Waves,
  Mic,
  Sparkles,
  SquareTerminal,
  ArrowUp,
  ArrowUpRight,
  WandSparkles,
  PanelRight,
  X,
  Power,
  Settings2,
  Headphones,
  Check,
  Cable,
  Maximize2,
  Minimize2,
  Activity,
  Disc3,
  SlidersVertical,
  FileAudio2,
  PlugZap,
  Workflow,
  Music4,
  SaveAll,
  LibraryBig,
  ShieldCheck,
  ArrowDown,
  ArrowRight,
  Keyboard,
  RefreshCw,
  Pencil,
  Grid2x2,
  PanelBottom,
  createElement,
} from 'lucide'
import type { Kind } from '../../../packages/model/project'

const icons = {
  AudioLines,
  ChevronDown,
  ChevronRight,
  Music2,
  Merge,
  Undo2,
  Redo2,
  Save,
  FolderOpen,
  FilePlus2,
  Import,
  Download,
  SkipBack,
  Play,
  Pause,
  Square,
  Repeat,
  Repeat1,
  Circle,
  Plus,
  MousePointer2,
  Scissors,
  Copy,
  Trash2,
  Magnet,
  Minus,
  ZoomIn,
  ZoomOut,
  CloudDownload,
  SlidersHorizontal,
  Piano,
  Drum,
  Guitar,
  Waves,
  Mic,
  Sparkles,
  SquareTerminal,
  ArrowUp,
  ArrowUpRight,
  WandSparkles,
  PanelRight,
  X,
  Power,
  Settings2,
  Headphones,
  Check,
  Cable,
  Maximize2,
  Minimize2,
  Activity,
  Disc3,
  SlidersVertical,
  FileAudio2,
  PlugZap,
  Workflow,
  Music4,
  SaveAll,
  LibraryBig,
  ShieldCheck,
  ArrowDown,
  ArrowRight,
  Keyboard,
  RefreshCw,
  Pencil,
  Grid2x2,
  PanelBottom,
}
export type Icon = keyof typeof icons
export const palette: Record<Kind, [string, Icon]> = {
  drums: ['#63DFB9', 'Drum'],
  bass: ['#B09BF3', 'Guitar'],
  keys: ['#72BAF4', 'Piano'],
  lead: ['#EDA76E', 'AudioLines'],
  pad: ['#E58AB4', 'Waves'],
  audio: ['#DED581', 'Mic'],
  master: ['#69E6BD', 'SlidersVertical'],
  bus: ['#B6C0D0', 'Workflow'],
}
export function icon(name: Icon, size = 16) {
  const svg = createElement(icons[name])
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('stroke-width', '1.8')
  svg.setAttribute('aria-hidden', 'true')
  return svg.outerHTML
}
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const input = (id: string) => $<HTMLInputElement>(id)
export const button = (id: string) => $<HTMLButtonElement>(id)
export const select = (id: string) => $<HTMLSelectElement>(id)
export const escape = (str: unknown) =>
  String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
export const format = (n: number) => Number(n.toFixed(2)).toString()
export function initIcons() {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => {
    el.outerHTML = icon(el.dataset.icon as Icon)
  })
  for (const el of document.querySelectorAll<HTMLButtonElement>('button[title]')) {
    if (!el.textContent?.trim()) el.setAttribute('aria-label', el.title.split(' · ')[0])
  }
  const apple = navigator.userAgent.includes('Macintosh')
  if (!apple)
    document
      .querySelectorAll<HTMLElement>('[title]')
      .forEach((el) => (el.title = el.title.replace('⇧', 'Shift+').replace('⌘', 'Ctrl+')))
  click('close', close)
  $<HTMLDialogElement>('modal').addEventListener('close', () => {
    if (!modal().open) $('content').innerHTML = ''
  })
}
let toastTimeout = 0
export function toast(message: string) {
  clearTimeout(toastTimeout)
  const t = $('toast')
  t.textContent = message
  toastTimeout = window.setTimeout(() => {
    t.textContent = ''
  }, 3800)
}
export function report(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  const value = message.replace(/^Error invoking remote method .+?: (?:Error: )?/, '').slice(0, 220)
  if (modal().open) {
    let e = $('modalError')
    if (!e) {
      e = document.createElement('p')
      e.id = 'modalError'
      $('content').append(e)
    }
    e.textContent = value
  } else toast(value)
}
export function click(name: string, fn: (e: MouseEvent) => unknown) {
  $(name).onclick = async (e) => {
    try {
      await fn(e)
    } catch (error) {
      report(error)
    }
  }
}
export const modal = () => $<HTMLDialogElement>('modal')
export function open(title: string, body: string) {
  $('heading').textContent = title
  $('content').innerHTML = body
  if (!modal().open) modal().showModal()
}
export function close() {
  modal().close()
}
export const choice = (id: string, glyph: Icon, title: string) =>
  `<button id="${id}" class="choice">${icon(glyph)}${escape(title)}</button>`
export function bind(actions: Record<string, () => unknown>) {
  for (const [id, fn] of Object.entries(actions))
    click(id, () => {
      close()
      return fn()
    })
}
export function active(id: string, on: boolean) {
  button(id).classList.toggle('active', on)
  button(id).setAttribute('aria-pressed', String(on))
}
export function canvasSize(el: HTMLCanvasElement, max = 4096) {
  const w = (el.width = Math.min(max, Math.round(el.clientWidth * 2))),
    h = (el.height = Math.round(el.clientHeight * 2))
  return { g: el.getContext('2d')!, w, h }
}
