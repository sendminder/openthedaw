import { get } from 'node:https'
import { createWriteStream } from 'node:fs'
import { unlink } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { Transform, type Readable } from 'node:stream'
import { basename, extname } from 'node:path'
import { z } from 'zod'
import { hash, identifier, label, type Asset } from '../../../packages/model/project'
import type { CatalogEntry } from '../../../packages/protocol'
import type { AudioHost } from './native/audio'
import { digest, fileHash } from './storage/files'

export const limit = 120 * 1024 * 1024
export const catalog = z.strictObject({
  version: z.literal(1),
  stems: z
    .array(
      z.strictObject({
        id: identifier,
        name: label,
        credit: label,
        license: label,
        bpm: z.number().positive().optional(),
        key: label.optional(),
        mood: label.optional(),
        sha256: hash,
        bytes: z.int().positive().max(limit),
        url: z.string().max(4096),
      }),
    )
    .max(500),
})
type Entry = CatalogEntry & { url: URL; sha256?: string; bytes?: number }

function httpsOnly(input: string, base?: URL) {
  const url = new URL(input, base)
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Use an HTTPS address without embedded credentials')
  if (base && url.origin !== base.origin) throw new Error('Catalog media must share its HTTPS origin')
  return url
}

function fetchStream(url: URL, max: number) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = get(
      url,
      { headers: { 'accept-encoding': 'identity' }, signal: AbortSignal.timeout(60000) },
      (response) => {
        if (response.statusCode !== 200 || Number(response.headers['content-length'] || 0) > max) {
          response.destroy()
          reject(
            new Error(
              response.statusCode === 200
                ? 'Download too large'
                : 'HTTPS ' + response.statusCode + ' · redirects are disabled',
            ),
          )
        } else resolve(response)
      },
    )
    request.on('error', () => reject(new Error('HTTPS download failed')))
  })
}

/** URLs stay in memory and are opened only by local user actions. */
export class Catalog {
  private entries = new Map<string, Entry>()
  private local = new Map<string, Asset>()
  constructor(
    private host: AudioHost,
    private fetch: (url: URL, max: number) => Promise<Readable> = fetchStream,
  ) {}
  list(): CatalogEntry[] {
    return Array.from(this.entries.values(), ({ id, name, credit, license, bpm, key, mood }) => ({
      id,
      name,
      credit,
      license,
      bpm,
      key,
      mood,
    }))
  }
  async load(address: string) {
    const url = httpsOnly(address)
    const next = new Map<string, Entry>()
    if (/\.(wav|aiff?|flac|mp3|ogg)$/i.test(url.pathname)) {
      const name = decodeURIComponent(basename(url.pathname)).slice(0, 100)
      const id = digest(url.href)
      next.set(id, { id, name, credit: url.hostname, license: 'Check source license', url })
    } else {
      const response = await this.fetch(url, 1024 * 1024)
      const data: Buffer[] = []
      let bytes = 0
      for await (const chunk of response) {
        bytes += chunk.length
        if (bytes > 1024 * 1024) throw new Error('Catalog exceeds 1 MiB')
        data.push(chunk)
      }
      const parsed = catalog.parse(JSON.parse(Buffer.concat(data).toString('utf8')))
      for (const row of parsed.stems) {
        if (next.has(row.id)) throw new Error('Duplicate catalog ID')
        next.set(row.id, { ...row, url: httpsOnly(row.url, url) })
      }
    }
    this.entries = next
    this.local.clear()
    return this.list()
  }
  async download(key: string) {
    const entry = this.entries.get(key)
    if (!entry) throw new Error('Select a stem from the current catalog')
    const ext = extname(entry.url.pathname).toLowerCase()
    if (!/^\.(wav|aiff?|flac|mp3|ogg)$/.test(ext)) throw new Error('Unsupported media type')
    const path = this.host.files.temp(ext)
    try {
      const stream = await this.fetch(entry.url, entry.bytes ?? limit)
      let loaded = 0
      const counter = new Transform({
        transform(chunk, _, done) {
          loaded += chunk.length
          done(loaded > (entry.bytes ?? limit) ? new Error('Stem too large') : null, chunk)
        },
      })
      await pipeline(stream, counter, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
      if (entry.bytes && loaded !== entry.bytes) throw new Error('Incomplete download')
      if (entry.sha256 && entry.sha256 !== (await fileHash(path))) throw new Error('Stem hash mismatch')
      const asset = {
        ...(await this.host.ingest(path)),
        catalogId: key,
        credit: entry.credit,
        license: entry.license,
      }
      if (this.entries.get(key) !== entry) throw new Error('The catalog changed')
      this.local.set(key, asset)
      return this.get(key)
    } finally {
      await unlink(path).catch(() => {})
    }
  }
  get(key: string) {
    const asset = this.local.get(key)
    if (!asset) throw new Error('Download this stem through the Library first')
    return { asset, name: this.entries.get(key)!.name }
  }
}
