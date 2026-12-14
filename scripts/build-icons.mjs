import { readFile, writeFile, mkdir, access } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { Resvg } from '@resvg/resvg-js'

const mark = await readFile('assets/mark.svg', 'utf8')
const door = mark.match(/<path d="([^"]+)"/)[1]
const tile =
  'M512 100 H644 C752 100 807 108 853 151 C909 201 924 257 924 380 V644 C924 767 909 823 853 873 C807 916 752 924 644 924 H380 C272 924 217 916 171 873 C115 823 100 767 100 644 V380 C100 257 115 201 171 151 C217 108 272 100 380 100 Z'
const artwork = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="graphite" x1="0" y1="0" x2="0.32" y2="1">
      <stop stop-color="#303639"/><stop offset="0.5" stop-color="#1b1f23"/><stop offset="1" stop-color="#0e1014"/>
    </linearGradient>
    <linearGradient id="mint" gradientUnits="userSpaceOnUse" x1="17" y1="2" x2="17" y2="30">
      <stop stop-color="#acffdf"/><stop offset="0.46" stop-color="#69e6bd"/><stop offset="1" stop-color="#34d6ad"/>
    </linearGradient>
    <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#ffffff" stop-opacity=".32"/><stop offset=".54" stop-color="#ffffff" stop-opacity=".07"/><stop offset="1" stop-color="#ffffff" stop-opacity=".14"/>
    </linearGradient>
    <filter id="drop" x="-16%" y="-16%" width="132%" height="132%">
      <feGaussianBlur stdDeviation="13"/>
    </filter>
  </defs>
  <path d="${tile}" fill="#040607" opacity=".26" filter="url(#drop)" transform="translate(0 15)"/>
  <path d="${tile}" fill="url(#graphite)" stroke="url(#rim)" stroke-width="6"/>
  <g transform="translate(512 512) scale(18.2) translate(-16 -15.7)" fill-rule="evenodd">
    <path d="${door}" fill="url(#mint)"/>
  </g>
</svg>`

// Rasterizing the 1024px artwork is expensive. Rebuild on source or platform changes.
const stamp = createHash('sha256')
  .update(process.platform)
  .update(mark)
  .update(await readFile(new URL(import.meta.url)))
  .digest('hex')
const required = ['app.svg', 'app.png', 'app.ico', ...(process.platform === 'darwin' ? ['app.icns'] : [])]
const current = await readFile('dist/icons/.stamp', 'utf8').catch(() => '')
if (
  current !== stamp ||
  !(await Promise.all(required.map((f) => access('dist/icons/' + f))).then(
    () => true,
    () => false,
  ))
) {
  await mkdir('dist/icons', { recursive: true })
  await writeFile('dist/icons/app.svg', artwork)
  const images = new Map()
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
    // Hint the jamb, panel and negative-space doorknob on a 16px grid.
    const miniature =
      '<g transform="scale(64)" fill="#7aebc6" fill-rule="evenodd"><path d="M4 3H11Q12 3 12 4V12H11V4H7L9 5V13L4 11.3ZM7 8V9.4H8.25V8Z"/></g>'
    const svg =
      size === 16
        ? artwork.replace(/<g transform=[^]*?<\/g>/, miniature)
        : size <= 32
          ? artwork.replace('scale(18.2)', 'scale(20)')
          : artwork
    images.set(size, new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng())
  }
  await writeFile('dist/icons/app.png', images.get(1024))

  // Use the platform encoder for legacy 16 and 32px entries and Retina variants.
  if (process.platform === 'darwin') {
    const folder = '.build/brand.iconset'
    await mkdir(folder, { recursive: true })
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const name = folder + '/icon_' + size + 'x' + size + (scale === 2 ? '@2x' : '') + '.png'
        await writeFile(name, images.get(size * scale))
      }
    }
    execFileSync('iconutil', ['-c', 'icns', folder, '-o', 'dist/icons/app.icns'])
  }
  const windows = [16, 24, 32, 48, 64, 128, 256]
  const table = Buffer.alloc(6 + 16 * windows.length)
  table.writeUInt16LE(1, 2)
  table.writeUInt16LE(windows.length, 4)
  let offset = table.length
  for (const [i, size] of windows.entries()) {
    const at = 6 + i * 16
    table[at] = table[at + 1] = size % 256
    table.writeUInt16LE(1, at + 4)
    table.writeUInt16LE(32, at + 6)
    table.writeUInt32LE(images.get(size).length, at + 8)
    table.writeUInt32LE(offset, at + 12)
    offset += images.get(size).length
  }
  await writeFile('dist/icons/app.ico', Buffer.concat([table, ...windows.map((s) => images.get(s))]))

  await writeFile('dist/icons/.stamp', stamp)
}
