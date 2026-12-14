import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, sep } from 'node:path'
import ts from 'typescript'

// Keep a small, auditable dependency graph. Check type imports too.
const rules = {
  'packages/model': ['zod'],
  'packages/protocol': ['packages/model'],
  'packages/session': ['packages/model', 'packages/protocol'],
  'packages/mcp': ['packages/model', 'node:', 'zod', '@modelcontextprotocol/sdk/'],
  'apps/desktop/main': [
    'packages/model',
    'packages/session',
    'packages/mcp',
    'packages/protocol',
    'node:',
    'zod',
    'electron',
    'node-pty',
  ],
  'apps/desktop/preload': ['packages/protocol', 'electron'],
  'apps/desktop/renderer': ['packages/model', 'packages/protocol', 'lucide', '@xterm/'],
} as const
const paths = Object.keys(rules) as (keyof typeof rules)[]
const slash = (s: string) => normalize(s).split(sep).join('/')
const sources = paths.flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((f) => slash(join(dir, f)))
    .filter((f) => f.endsWith('.ts')),
)
const sourceSet = new Set(sources)
const resolveLocal = (path: string, specifier: string) => {
  const target = slash(join(dirname(path), specifier))
  const file = [target, target + '.ts', target + '/index.ts'].find((f) => sourceSet.has(f))
  assert(file, 'Cannot resolve ' + specifier + ' from ' + path)
  return file
}
const layer = (s: string) => paths.find((d) => s.startsWith(d + '/'))!
test('the desktop, project, session and MCP modules only depend on allowed layers', () => {
  const graph = new Map<string, string[]>()
  for (const file of sources) {
    const code = readFileSync(file, 'utf8')
    const deps: string[] = []
    const current = layer(file)
    for (const { fileName: ref } of ts.preProcessFile(code, true, true).importedFiles) {
      if (ref.endsWith('.css') && current === 'apps/desktop/renderer') continue
      const local = ref.startsWith('.')
      const dest = local ? resolveLocal(file, ref) : ref
      if (local) deps.push(dest)
      const target = local ? layer(dest) : null
      const allowed =
        current === target ||
        rules[current].some((rule) =>
          local
            ? rule === target
            : rule.endsWith('/') || rule === 'node:'
              ? ref.startsWith(rule)
              : ref === rule,
        )
      assert(allowed, 'Forbidden dependency ' + file + ' → ' + dest)
    }
    graph.set(file, deps)
  }
  const visited = new Set<string>()
  const visit = (file: string, chain: string[]) => {
    assert(!chain.includes(file), 'Dependency cycle ' + [...chain, file].join(' → '))
    if (visited.has(file)) return
    for (const dep of graph.get(file) || []) visit(dep, [...chain, file])
    visited.add(file)
  }
  for (const name of graph.keys()) visit(name, [])
  assert.equal(visited.size, sources.length)
})
