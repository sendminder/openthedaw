import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { mkdtemp, rename, rm, stat } from 'node:fs/promises'
import { duration, RATE, type Project } from '../../../../packages/model/project'
import { catalog, limit } from '../catalog'
import type { AudioHost } from '../native/audio'
import { fileHash, writeJson } from './files'

type Attribution = { credit: string; license: string; tail: number }

/** Publish only a complete directory. This operation never uploads the rendered files. */
export async function exportStems(host: AudioHost, project: Project, folder: string, meta: Attribution) {
  if (!project.tracks.length) throw new Error('Add a track before exporting stems.')
  const to = duration(project) + Math.round(meta.tail * RATE)
  if (to * 6 + 4096 > limit)
    throw new Error(
      'The library accepts up to 120 MiB per stem. Export individual WAV files for longer songs.',
    )
  if (existsSync(folder)) throw new Error('Choose a new folder name for this stem pack.')
  const stage = await mkdtemp(join(dirname(folder), '.otd-stems-'))
  try {
    const stems = []
    for (const [index, track] of project.tracks.entries()) {
      const fileName =
        String(index + 1).padStart(2, '0') +
        '-' +
        (track.name.replace(/[^\p{L}\p{N}-]+/gu, '-').slice(0, 48) || 'track') +
        '.wav'
      const dest = join(stage, fileName)
      const result = await host.render(project, { track: track.id, dest, to })
      if (result.frames !== to) throw new Error('Incomplete render for ' + track.name)
      const sha256 = await fileHash(dest)
      const moods = new Set(track.clips.flatMap((c) => (c.type === 'pattern' ? [c.mood] : [])))
      stems.push({
        id: track.id,
        name: track.name,
        url: encodeURIComponent(fileName),
        bpm: project.bpm,
        credit: meta.credit,
        license: meta.license,
        sha256,
        bytes: (await stat(dest)).size,
        mood: moods.size === 1 ? [...moods][0] : undefined,
      })
    }
    await writeJson(join(stage, 'catalog.json'), catalog.parse({ version: 1, stems }))
    await rename(stage, folder)
  } catch (e) {
    await rm(stage, { recursive: true, force: true })
    throw e
  }
}
