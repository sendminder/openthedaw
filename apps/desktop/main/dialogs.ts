import { dialog, systemPreferences, type BrowserWindow } from 'electron'
import { basename, extname, join } from 'node:path'
import { mkdir } from 'node:fs/promises'

const audio = ['wav', 'aiff', 'aif', 'flac', 'ogg', 'mp3', 'mid', 'midi']
const project = ['json', 'otd']
export class Dialogs {
  constructor(
    private window: BrowserWindow,
    private testRoot?: string,
  ) {}
  async select(kind: 'project' | 'media' | 'plugin') {
    if (this.testRoot) {
      if (kind === 'plugin') return [join(this.testRoot, 'OTD Test Gain.vst3')]
      if (kind === 'project') return [join(this.testRoot, 'Saved.otdproject', 'project.json')]
      return [join(this.testRoot, 'import.wav')]
    }
    const { filePaths } = await dialog.showOpenDialog(this.window, {
      title:
        kind === 'project'
          ? 'Open project.json inside a project folder or a legacy .otd file'
          : kind === 'media'
            ? 'Import audio or MIDI'
            : 'Choose a trusted VST3 effect',
      properties: kind === 'media' ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [
        { name: kind, extensions: kind === 'project' ? project : kind === 'media' ? audio : ['vst3'] },
      ],
    })
    return filePaths
  }
  async save(name: string, ext: 'wav' | 'mid' | 'otdproject' | 'otdstems') {
    if (this.testRoot) {
      await mkdir(this.testRoot, { recursive: true })
      return join(this.testRoot, 'Saved.' + ext)
    }
    const safe = basename(name.replace(/[\\/:*?"<>|]/g, '-')).slice(0, 96)
    const { filePath } = await dialog.showSaveDialog(this.window, {
      title: ext === 'otdproject' ? 'Save as a new project folder' : 'Export',
      defaultPath: safe + '.' + ext,
      filters: [{ name: ext, extensions: [ext] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (!filePath) return
    return extname(filePath).toLowerCase() === '.' + ext ? filePath : filePath + '.' + ext
  }
  async confirm(message: string, detail: string, yes: string) {
    if (this.testRoot) return true
    return (
      (
        await dialog.showMessageBox(this.window, {
          type: 'question',
          message,
          detail,
          buttons: ['Cancel', yes],
          defaultId: 0,
          cancelId: 0,
        })
      ).response === 1
    )
  }
  async unsaved(name: string): Promise<'save' | 'cancel' | 'discard'> {
    if (this.testRoot) return 'discard'
    const { response } = await dialog.showMessageBox(this.window, {
      type: 'question',
      message: 'Save changes to “' + name + '” before closing?',
      detail: 'Unsaved changes will be lost if you close without saving.',
      buttons: ['Save', 'Cancel', 'Don’t Save'],
      defaultId: 0,
      cancelId: 1,
    })
    return response === 0 ? 'save' : response === 2 ? 'discard' : 'cancel'
  }
  async microphone() {
    return (
      !!this.testRoot ||
      process.platform !== 'darwin' ||
      (await systemPreferences.askForMediaAccess('microphone'))
    )
  }
}
