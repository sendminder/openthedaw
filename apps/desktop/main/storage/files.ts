import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, open, readFile, rename, stat, unlink, lstat } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { hash } from '../../../../packages/model/project'

export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
export async function fileHash(path: string) {
  const h = createHash('sha256')
  for await (const bytes of createReadStream(path)) h.update(bytes)
  return h.digest('hex')
}
export async function readJson(file: string, limit = 32 * 1024 * 1024): Promise<unknown> {
  const info = await lstat(file)
  if (!info.isFile() || info.size > limit) throw new Error('Invalid or oversized file')
  return JSON.parse(await readFile(file, 'utf8'))
}
export async function atomically(target: string, write: (stage: string) => Promise<void>) {
  const temp = join(dirname(target), '.otd-' + randomUUID() + '.tmp')
  try {
    await write(temp)
    const f = await open(temp, 'r+')
    try {
      await f.sync()
    } finally {
      await f.close()
    }
    await rename(temp, target)
  } finally {
    await unlink(temp).catch(() => {})
  }
}
export async function writeJson(target: string, data: unknown) {
  await atomically(target, async (path) => {
    const f = await open(path, 'wx', 0o600)
    try {
      await f.writeFile(JSON.stringify(data))
    } finally {
      await f.close()
    }
  })
}

export type Store = 'audio' | 'states' | 'originals'
const suffix = { audio: '.wav', states: '.bin', originals: '.source' }
export const storedPath = (folder: string, type: Store, key: string) =>
  join(folder, type, hash.parse(key) + suffix[type])

async function directory(dir: string) {
  await mkdir(dir, { recursive: true })
  if (!(await lstat(dir)).isDirectory()) throw new Error('Choose a directory, not a link')
}
export async function requireFile(path: string, max: number) {
  const info = await stat(path)
  if (!info.isFile() || info.size > max || !info.size) throw new Error('Invalid or oversized audio asset')
}

export class Assets {
  constructor(readonly root: string) {}
  async init() {
    await directory(this.root)
    for (const name of ['audio', 'states', 'originals', 'temp']) await directory(join(this.root, name))
  }
  temp(extension = '.wav') {
    return join(this.root, 'temp', randomUUID() + extension)
  }
  file(type: Store, key: string) {
    return storedPath(this.root, type, key)
  }
  async add(path: string, type: Store) {
    const key = await fileHash(path)
    await this.transfer(path, this.root, type, key)
    return key
  }
  async transfer(src: string, folder: string, type: Store, key: string) {
    const dest = storedPath(folder, type, key)
    await directory(dirname(dest))
    const srcInfo = await lstat(src)
    if (!srcInfo.isFile() || srcInfo.size > (type === 'states' ? 16 : 768) * 1024 * 1024)
      throw new Error('Invalid asset ' + key.slice(0, 12))
    if (
      (await lstat(dest).catch(() => null))?.isFile() &&
      (await fileHash(dest)) === key &&
      (await fileHash(src)) === key
    )
      return
    await atomically(dest, async (stage) => {
      await copyFile(src, stage)
      if ((await fileHash(stage)) !== key) throw new Error('Asset hash mismatch · ' + key.slice(0, 12))
    })
  }
  async state(bytes: Buffer) {
    const key = digest(bytes)
    await atomically(this.file('states', key), async (tmp) => {
      const f = await open(tmp, 'wx', 0o600)
      try {
        await f.writeFile(bytes)
      } finally {
        await f.close()
      }
    })
    return key
  }
}
