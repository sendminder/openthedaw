import { readFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { z } from 'zod'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { definitions, parseTool, type ToolRequest, type ToolResult } from './tools'

async function invoke(request: ToolRequest) {
  const connection = process.argv[2]
  if (!connection) throw new Error('Pass the running desktop connection file as the first argument')
  const { endpoint, token } = JSON.parse(await readFile(connection, 'utf8'))
  return new Promise<ToolResult>((resolve, reject) => {
    const socket = createConnection({ path: endpoint })
    let data = ''
    socket.setEncoding('utf8')
    socket.setTimeout(190000, () => socket.destroy(new Error('DAW request timed out')))
    socket.on('error', reject)
    socket.on('connect', () => socket.write(JSON.stringify({ token, ...request }) + '\n'))
    socket.on('data', (chunk) => {
      data += chunk
      if (data.length > 5 * 1024 * 1024) socket.destroy(new Error('Response too large'))
    })
    socket.on('end', () => {
      try {
        const reply = JSON.parse(data)
        if (reply.error) throw new Error(reply.error)
        resolve(reply)
      } catch (e) {
        reject(e)
      }
    })
  })
}
const server = new Server(
  { name: 'openthedaw', version: '0.3.0' },
  {
    capabilities: { tools: {} },
    instructions:
      'Inspect the project and selection before editing. Modify existing targets when asked to edit. Generate new tracks only when requested. Preview a coherent group of changes and describe the result. Never assume an audio response is audible to your model. Do not expose audio without user consent.',
  },
)
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: Object.entries(definitions).map(([name, t]) => ({
    name,
    description: t.description,
    inputSchema: z.toJSONSchema(t.input, { target: 'draft-7' }) as Tool['inputSchema'],
  })),
}))
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  try {
    const reply = await invoke(parseTool(params.name, params.arguments ?? {}))
    return {
      content: [
        { type: 'text' as const, text: reply.text },
        ...(reply.audio ? [{ type: 'audio' as const, data: reply.audio, mimeType: 'audio/wav' }] : []),
      ],
    }
  } catch (error) {
    return {
      isError: true,
      content: [{ type: 'text' as const, text: error instanceof Error ? error.message : 'DAW unavailable' }],
    }
  }
})
server.connect(new StdioServerTransport()).catch((e) => {
  console.error(e)
  process.exitCode = 1
})
