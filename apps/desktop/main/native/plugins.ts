import { realpath } from 'node:fs/promises'
import { extname } from 'node:path'
import { z } from 'zod'
import { identifier, parameterId, pluginRef } from '../../../../packages/model/project'
import type { Plugin } from '../../../../packages/protocol'
import { digest, readJson, writeJson } from '../storage/files'
import { isolated } from './process'

const control = z.strictObject({
  id: parameterId,
  name: z.string().max(256),
  unit: z.string().max(256),
  value: z.number().min(0).max(1),
})
const registered = pluginRef.extend({
  description: z.string().max(65536),
  controls: z.array(control).max(4096),
})
const scanned = registered.omit({ key: true }).extend({ uid: z.int() })
type Registered = z.infer<typeof registered>

/** Plugin descriptions (including native paths) exist only in the local registry. */
export class PluginRegistry {
  private entries = new Map<string, Registered>()
  private blocked = new Set<string>()
  constructor(
    private exe: string,
    private path: string,
  ) {}
  async init() {
    const saved = await readJson(this.path).catch(() => [])
    for (const item of z.array(registered).parse(saved)) this.entries.set(item.key, item)
  }
  list(): Plugin[] {
    return Array.from(this.entries.values(), ({ key, controls, name, vendor, version }) => ({
      key,
      controls,
      name,
      vendor,
      version,
    }))
  }
  get(key: string) {
    return this.blocked.has(key) ? undefined : this.entries.get(key)
  }
  quarantine(keys: string[]) {
    for (const key of keys) this.blocked.add(key)
  }
  async register(path: string) {
    const full = await realpath(path)
    if (extname(full).toLowerCase() !== '.vst3') throw new Error('Choose a .vst3 bundle')
    const result = z.array(scanned).parse(await isolated(this.exe, 'scan', { path: full }, 30000))
    const next = new Map(this.entries)
    for (const { uid, ...desc } of result) {
      const key = identifier.parse(digest(JSON.stringify([uid, desc.vendor, desc.name])))
      next.set(key, { ...desc, key })
      this.blocked.delete(key)
    }
    await writeJson(this.path, Array.from(next.values()))
    this.entries = next
    return result.length
  }
}
