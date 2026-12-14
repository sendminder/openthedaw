import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Studio, RequestName } from '../../../packages/protocol'

function request<K extends RequestName>(key: K): Studio[K] {
  return ((...args: unknown[]) => ipcRenderer.invoke('studio:' + key, ...args)) as Studio[K]
}
function listen<T>(name: string, fn: (data: T) => void) {
  const handler = (_event: Electron.IpcRendererEvent, data: T) => fn(data)
  ipcRenderer.on(name, handler)
  return () => {
    ipcRenderer.off(name, handler)
  }
}

// Do not expose ipcRenderer or an arbitrary path argument to a web document.
const studio: Studio = {
  state: request('state'),
  setSelection: request('setSelection'),
  plan: request('plan'),
  cancelPlan: request('cancelPlan'),
  edit: request('edit'),
  previewGain: request('previewGain'),
  propose: request('propose'),
  review: request('review'),
  history: request('history'),
  transport: request('transport'),
  project: request('project'),
  importFiles: (tick, files) =>
    ipcRenderer.invoke(
      'studio:importFiles',
      tick,
      files?.map((file) => webUtils.getPathForFile(file)),
    ),
  export: request('export'),
  analyze: request('analyze'),
  device: request('device'),
  record: request('record'),
  audition: request('audition'),
  registerPlugin: request('registerPlugin'),
  insertPlugin: request('insertPlugin'),
  catalog: request('catalog'),
  download: request('download'),
  consent: request('consent'),
  shellStart: request('shellStart'),
  shellInput: (...args) => ipcRenderer.send('terminal:input', ...args),
  shellResize: (...args) => ipcRenderer.send('terminal:resize', ...args),
  shellStop: (...args) => ipcRenderer.send('terminal:stop', ...args),
  onState: (fn) => listen('session', fn),
  onView: (fn) => listen('view', fn),
  onMeter: (fn) => listen('meter', fn),
  onShell: (fn) => listen('terminal:data', fn),
  onNotice: (fn) => listen('notice', fn),
}
contextBridge.exposeInMainWorld('studio', studio)
