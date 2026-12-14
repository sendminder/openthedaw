import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'

const MAX_PACKET = 64 * 1024 * 1024
type Pending = { resolve: (result: unknown) => void; reject: (e: Error) => void; timeout: NodeJS.Timeout }

export function binaryAt(dir: string) {
  return join(dir, 'bin', process.platform === 'win32' ? 'otd-engine.exe' : 'otd-engine')
}

/** A length-prefixed, versioned connection. No use of the MCP stdio channel here. */
export class NativeProcess {
  private child: ChildProcessWithoutNullStreams
  private sequence = 0
  private pending = new Map<number, Pending>()
  private closed = false
  private chunks: Buffer[] = []
  private available = 0
  private size = 0
  private diagnostic = ''

  constructor(
    executable: string,
    private lost?: (error: Error) => void,
    test = false,
  ) {
    this.child = spawn(executable, test ? ['--test-clock'] : [], { stdio: 'pipe', windowsHide: true })
    this.child.on('error', (e) => this.fail(e))
    this.child.stdin.on('error', (e) => this.fail(e))
    this.child.stdout.on('data', (part: Buffer) => this.receive(part))
    this.child.stderr.on('data', (part) => {
      this.diagnostic = (this.diagnostic + part.toString()).slice(-1024)
    })
    this.child.on('close', (code, signal) => {
      this.fail(new Error('Audio engine closed (' + (signal ?? code) + '). ' + this.diagnostic))
    })
  }

  private take(n: number) {
    const buffer = Buffer.allocUnsafe(n)
    let pos = 0
    while (pos < n) {
      const piece = this.chunks[0],
        length = Math.min(n - pos, piece.length)
      piece.copy(buffer, pos, 0, length)
      if (length === piece.length) this.chunks.shift()
      else this.chunks[0] = piece.subarray(length)
      this.available -= length
      pos += length
    }
    return buffer
  }
  private receive(part: Buffer) {
    this.chunks.push(part)
    this.available += part.length
    try {
      while (!this.closed) {
        if (!this.size) {
          if (this.available < 4) return
          this.size = this.take(4).readUInt32BE()
          if (!this.size || this.size > MAX_PACKET) throw new Error('Invalid engine packet')
        }
        if (this.available < this.size) return
        const msg = JSON.parse(this.take(this.size).toString('utf8'))
        this.size = 0
        const pending = this.pending.get(msg.id)
        if (!pending) throw new Error('Unknown engine request')
        clearTimeout(pending.timeout)
        this.pending.delete(msg.id)
        if (msg.error) pending.reject(new Error(String(msg.error)))
        else pending.resolve(msg.result)
      }
    } catch (e) {
      this.fail(e as Error)
    }
  }
  private fail(e: Error) {
    if (this.closed) return
    this.closed = true
    for (const p of this.pending.values()) {
      clearTimeout(p.timeout)
      p.reject(e)
    }
    this.pending.clear()
    this.child.kill('SIGKILL')
    this.lost?.(e)
  }
  call<T>(method: string, params: unknown = {}, milliseconds = 30000): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Audio engine not connected'))
    if (this.pending.size >= 32) return Promise.reject(new Error('Audio engine busy'))
    const id = ++this.sequence
    const body = Buffer.from(JSON.stringify({ version: 2, id, method, params }))
    if (body.length > MAX_PACKET) return Promise.reject(new Error('Engine request too large'))
    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => this.fail(new Error(method + ' timed out')), milliseconds)
      this.pending.set(id, { resolve: resolve as Pending['resolve'], reject, timeout })
      const header = Buffer.alloc(4)
      header.writeUInt32BE(body.length)
      this.child.stdin.write(header)
      this.child.stdin.write(body)
    })
  }
  close() {
    if (this.closed) return
    this.closed = true
    for (const p of this.pending.values()) {
      clearTimeout(p.timeout)
      p.reject(new Error('Engine shutdown'))
    }
    this.pending.clear()
    this.child.stdin.end()
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 3000)
    timer.unref()
    this.child.once('close', () => clearTimeout(timer))
  }
}

/** Each untrusted scan and each offline render has its own process lifetime. */
export async function isolated<T>(exe: string, method: string, params: unknown, timeout = 60000) {
  const worker = new NativeProcess(exe)
  try {
    return await worker.call<T>(method, params, timeout)
  } finally {
    worker.close()
  }
}
