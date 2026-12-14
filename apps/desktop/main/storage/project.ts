import { join, dirname, basename, extname } from 'node:path'
import { lstat, mkdir, unlink } from 'node:fs/promises'
import { channels, validateProject, type Project } from '../../../../packages/model/project'
import { readJson, storedPath, writeJson, type Store } from './files'
import { migrate } from './legacy'
import { AudioHost } from '../native/audio'

function entries(p: Project) {
  const assets = new Map<string, Store>()
  const add = (kind: Store, key: string) => assets.set(key, kind)
  for (const t of channels(p)) {
    if (t.frozen) add('audio', t.frozen.asset.hash)
    for (const f of t.fx) if (f.type === 'vst3' && f.state) add('states', f.state)
    for (const c of t.clips)
      if (c.type === 'audio') {
        add('audio', c.asset.hash)
        if (c.asset.original && c.asset.original !== c.asset.hash) add('originals', c.asset.original)
      }
  }
  return assets
}

/** A project is portable. Only manifest-relative, content-addressed files are transferred. */
export class Projects {
  readonly recovery: string
  private journal = Promise.resolve()
  constructor(readonly host: AudioHost) {
    this.recovery = join(host.files.root, 'recovery.json')
  }

  async open(input: string) {
    if (extname(input).toLowerCase() === '.otd') {
      const project = await migrate(await readJson(input, 192 * 1024 * 1024), this.host)
      return { project, location: undefined }
    }
    const folder = basename(input) === 'project.json' ? dirname(input) : input
    if (!(await lstat(folder)).isDirectory()) throw new Error('Choose a .otdproject folder or project.json')
    const p = validateProject(await readJson(join(folder, 'project.json')))
    for (const [hash, kind] of entries(p)) {
      const src = storedPath(folder, kind, hash)
      if (!(await lstat(dirname(src))).isDirectory()) throw new Error('Invalid linked media directory')
      await this.host.files.transfer(src, this.host.files.root, kind, hash)
    }
    return { project: p, location: folder }
  }
  async save(folder: string, project: Project) {
    const { files } = this.host
    await mkdir(folder, { recursive: true })
    if (!(await lstat(folder)).isDirectory()) throw new Error('Invalid project location')
    const p = validateProject(await this.host.snapshot(project))
    for (const [hash, kind] of entries(p)) await files.transfer(files.file(kind, hash), folder, kind, hash)
    await writeJson(join(folder, 'project.json'), p)
  }
  recover(p?: Project) {
    const task = this.journal.then(async () => {
      if (p) await writeJson(this.recovery, p)
      else
        await unlink(this.recovery).catch((e) => {
          if (e.code !== 'ENOENT') throw e
        })
    })
    this.journal = task.catch(() => {})
    return task
  }
  async loadRecovery() {
    await this.journal
    return validateProject(await readJson(this.recovery))
  }
}
