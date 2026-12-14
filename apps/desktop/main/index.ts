import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import type { RequestHandlers, RequestName } from '../../../packages/protocol'
import { serveTools } from './mcp/connection'
import { Assets } from './storage/files'
import { AudioHost } from './native/audio'
import { binaryAt } from './native/process'
import { PluginRegistry } from './native/plugins'
import { Workspace } from './workspace'
import { Dialogs } from './dialogs'
import { Terminals } from './terminal'

const testRoot = !app.isPackaged ? process.env.OTD_TEST_ROOT : undefined
if (testRoot) app.setPath('userData', testRoot)
else if (app.isPackaged) app.setPath('userData', join(app.getPath('appData'), 'OpenTheDAW Studio'))
app.setName('OpenTheDAW')
if (testRoot) app.dock?.hide()
const agent = z.enum(['codex', 'claude'])
const cols = z.int().min(2).max(1000),
  rows = z.int().min(1).max(500)

async function boot() {
  const root = app.getPath('userData')
  const page = join(__dirname, 'ui', 'index.html')
  const icon = join(__dirname, 'icons', process.platform === 'win32' ? 'app.ico' : 'app.png')
  if (!testRoot && !app.isPackaged) app.dock?.setIcon(icon)
  const win = new BrowserWindow({
    icon,
    show: false,
    title: 'OpenTheDAW',
    width: 1460,
    height: 930,
    minWidth: 940,
    minHeight: 670,
    backgroundColor: '#101113',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      spellcheck: false,
    },
  })
  const trusted = (e: IpcMainEvent | IpcMainInvokeEvent) =>
    e.sender === win.webContents &&
    e.senderFrame === win.webContents.mainFrame &&
    e.senderFrame.url === pathToFileURL(page).href
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  win.webContents.session.setPermissionCheckHandler(() => false)
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
    )
  } else Menu.setApplicationMenu(null)
  const send = (channel: string, payload: unknown) => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
  const notify = (s: string) => send('notice', s)
  const assets = new Assets(join(root, 'workspace'))
  await assets.init()
  const exe = binaryAt(__dirname)
  const registry = new PluginRegistry(exe, join(root, 'plugins.json'))
  await registry.init()
  const dialogs = new Dialogs(win, testRoot)
  let closing = false,
    asking = false,
    ready = false
  const audio = new AudioHost(
    exe,
    assets,
    registry,
    (error) => {
      console.error(error.message)
      if (!closing && ready) void workspace.reconnect()
    },
    !!testRoot,
  )
  const workspace = new Workspace(
    audio,
    dialogs,
    {
      notify,
      state: (s) => send('session', s),
      focus: (v) => send('view', v),
    },
    () => terminals?.close(),
  )
  await workspace.start()
  const tools = await serveTools(root, (request) => workspace.operations.run(request))
  const terminals = new Terminals(
    join(root, 'assistant'),
    join(__dirname, 'mcp.cjs'),
    tools.descriptor,
    (data) => send('terminal:data', data),
  )
  const handlers: RequestHandlers = {
    ...workspace.handlers(),
    shellStart: (name, width, height) =>
      terminals.start(agent.parse(name), cols.parse(width), rows.parse(height)),
  }
  for (const key of Object.keys(handlers) as RequestName[]) {
    ipcMain.handle('studio:' + key, (event, ...args) => {
      if (!trusted(event) || closing) throw new Error('Unknown editor frame')
      return Reflect.apply(handlers[key], null, args)
    })
  }
  ipcMain.on('terminal:input', (e, name, data) => {
    if (trusted(e) && agent.safeParse(name).success && typeof data === 'string' && data.length <= 65536)
      terminals.input(name, data)
  })
  ipcMain.on('terminal:resize', (e, name, width, height) => {
    if (
      trusted(e) &&
      agent.safeParse(name).success &&
      cols.safeParse(width).success &&
      rows.safeParse(height).success
    )
      terminals.resize(name, width, height)
  })
  ipcMain.on('terminal:stop', (e, name) => {
    if (trusted(e) && agent.safeParse(name).success) terminals.stop(name)
  })
  ready = true
  let polling = false,
    lastError = ''
  const timer = setInterval(async () => {
    if (polling || closing) return
    polling = true
    try {
      const meter = await audio.poll()
      send('meter', meter)
      lastError = ''
    } catch (e) {
      if (e instanceof Error && e.message !== lastError) {
        notify(e.message)
        lastError = e.message
      }
    } finally {
      polling = false
    }
  }, 40)
  win.on('close', (event) => {
    if (closing) return
    event.preventDefault()
    if (asking) return
    asking = true
    workspace
      .canQuit()
      .then(async (yes) => {
        if (!yes) return
        closing = true
        clearInterval(timer)
        workspace.planner.cancel()
        workspace.session.dispose()
        terminals.close()
        audio.close()
        await tools.close()
        win.destroy()
      })
      .catch((e) => notify(String(e)))
      .finally(() => {
        asking = false
      })
  })
  win.webContents.on('render-process-gone', (_e, d) => {
    if (!closing && d.reason !== 'clean-exit') {
      workspace.planner.cancel()
      win.reload()
    }
  })
  await win.loadFile(page)
  if (!testRoot) win.show()
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore()
    win.focus()
  })
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('window-all-closed', () => app.quit())
  app
    .whenReady()
    .then(boot)
    .catch((error) => {
      console.error(error)
      if (!testRoot) dialog.showErrorBox('OpenTheDAW', String(error))
      app.exit(1)
    })
}
