import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chmod, mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { writeJson } from '../storage/files'
import { parseTool, type ToolRequest, type ToolResult } from '../../../../packages/mcp/tools'

/** The descriptor is per app instance, private to the local user and never saved with the song. */
export async function serveTools(root: string, run: (request: ToolRequest) => Promise<ToolResult>) {
  const secret = randomBytes(32)
  const windows = process.platform === 'win32'
  const folder = windows
    ? ''
    : await mkdtemp(join('/tmp', 'otd-')).catch(() => mkdtemp(join(tmpdir(), 'otd-')))
  const endpoint = windows ? '\\\\.\\pipe\\otd-' + randomBytes(16).toString('hex') : join(folder, 'control')
  const descriptor = join(root, 'connection.json')
  const server = createServer((socket) => {
    let buffer = ''
    socket.setEncoding('utf8')
    socket.setTimeout(10000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.on('data', async (chunk) => {
      buffer += chunk
      if (buffer.length > 1024 * 1024) {
        socket.destroy()
        return
      }
      if (!buffer.includes('\n')) return
      socket.pause()
      socket.setTimeout(0)
      try {
        const { token, tool, args } = JSON.parse(buffer)
        if (typeof token !== 'string' || token.length !== 64) throw new Error('Invalid session')
        const given = Buffer.from(token, 'hex')
        if (given.length !== secret.length || !timingSafeEqual(secret, given))
          throw new Error('Invalid session')
        const result = await run(parseTool(tool, args))
        socket.end(JSON.stringify(result))
      } catch (error) {
        const message = error instanceof Error ? error.message : 'DAW operation failed'
        socket.end(JSON.stringify({ error: message.slice(0, 1600) }))
      }
    })
  })
  server.maxConnections = 12
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(endpoint, () => {
      server.off('error', reject)
      resolve()
    })
  })
  if (!windows) await chmod(endpoint, 0o600)
  await writeJson(descriptor, { endpoint, token: secret.toString('hex') })
  return {
    descriptor,
    close: async () => {
      server.close()
      await unlink(descriptor).catch(() => {})
      if (folder) await rmdir(folder).catch(() => {})
    },
  }
}
