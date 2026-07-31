/**
 * 生成「高清图片」资产（不依赖外网下载，程序化生成 1920×1080 抽象壁纸）。
 * 输出：public/img/gallery/*.{webp,avif}（多档宽度）+ public/img/hero-*.{webp,avif}
 * 以及 src/gallery-images.json（Gallery 组件的响应式图源清单）。
 *
 * 用法：node scripts/generate-images.mjs
 * 依赖：sharp（原生模块，npm 安装时自动下载预编译二进制）
 */
import sharp from 'sharp'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const IMG_DIR = join(ROOT, 'public', 'img')
const GALLERY_DIR = join(IMG_DIR, 'gallery')

/* ---------- 确定性 PRNG ---------- */
function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* ---------- 调色板（若干 RGB 色标，0→1 线性插值） ---------- */
const PALETTES = {
  aurora:   [[0x0b, 0x0e, 0x14], [0x1b, 0x2a, 0x5e], [0x5c, 0x2b, 0x8f], [0x00, 0xc9, 0xa7]],
  sunset:   [[0x16, 0x0b, 0x2c], [0x7c, 0x2b, 0x8f], [0xff, 0x5c, 0x7a], [0xff, 0xb4, 0x54]],
  ocean:    [[0x04, 0x14, 0x22], [0x0b, 0x4a, 0x6f], [0x2a, 0x8f, 0xb5], [0x9b, 0xe0, 0xd8]],
  forest:   [[0x06, 0x16, 0x0c], [0x14, 0x3d, 0x1f], [0x2f, 0x7a, 0x3f], [0xa8, 0xe0, 0x6f]],
  ember:    [[0x12, 0x09, 0x09], [0x5c, 0x14, 0x10], [0xc0, 0x3a, 0x16], [0xff, 0x9e, 0x3d]],
  lavender: [[0x0c, 0x0b, 0x16], [0x3b, 0x2a, 0x6b], [0x8f, 0x6c, 0xd8], [0xd9, 0xbf, 0xff]],
  gold:     [[0x12, 0x10, 0x08], [0x4a, 0x36, 0x10], [0xa8, 0x79, 0x1a], [0xff, 0xd1, 0x66]],
  glacier:  [[0x06, 0x12, 0x1a], [0x0f, 0x3d, 0x5c], [0x4a, 0xa8, 0xff], [0xd6, 0xf2, 0xff]],
  cosmic:   [[0x05, 0x06, 0x12], [0x1a, 0x13, 0x3c], [0x4b, 0x2a, 0x8f], [0x7c, 0x5c, 0xff], [0x00, 0xc9, 0xa7]],
}

function colorAt(stops, t) {
  const n = stops.length
  if (t <= 0) return stops[0]
  if (t >= 1) return stops[n - 1]
  const f = t * (n - 1)
  const i = Math.floor(f)
  const k = f - i
  const a = stops[i]
  const b = stops[Math.min(i + 1, n - 1)]
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ]
}

/** 分层正弦波 + 噪点 + 暗角 → 生成一幅 1920×1080 的 RGBA 抽象图 */
function buildArt(width, height, stops, seed) {
  const rand = mulberry32(seed)
  const f = [rand() * 1.6 + 0.3, rand() * 1.6 + 0.3, rand() * 1.6 + 0.3]
  const ph = [rand() * Math.PI * 2, rand() * Math.PI * 2, rand() * Math.PI * 2]
  const grain = rand() * 0.22 + 0.04
  const buf = Buffer.alloc(width * height * 4)
  const gx = (2 * Math.PI) / width
  const gy = (2 * Math.PI) / height
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v =
        0.5 * Math.sin(x * gx * f[0] * 2 + Math.sin(y * gy * f[0] * 2) * 1.2 + ph[0]) +
        0.5 * Math.sin(y * gy * f[1] * 3 + Math.cos(x * gx * f[1] * 2) * 0.8 + ph[1]) +
        0.25 * Math.sin((x + y) * gx * f[2] * 1.5 + ph[2])
      let t = v / 1.25 + 0.5
      t += (rand() * 2 - 1) * grain
      t = Math.min(1, Math.max(0, t))
      // 暗角
      const dx = (x / width - 0.5) * 2
      const dy = (y / height - 0.5) * 2
      const d = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 0.8)
      t *= 1 - 0.32 * d
      const [r, g, b] = colorAt(stops, t)
      const o = (y * width + x) * 4
      buf[o] = r
      buf[o + 1] = g
      buf[o + 2] = b
      buf[o + 3] = 255
    }
  }
  return buf
}

async function encode(raw, outPath, width, fmt, quality) {
  const h = Math.round((width * 9) / 16)
  let pipeline = sharp(raw, { raw: { width: 1920, height: 1080, channels: 4 } }).resize(width, h)
  if (fmt === 'webp') pipeline = pipeline.webp({ quality, effort: 4 })
  else pipeline = pipeline.avif({ quality, effort: 4 })
  await pipeline.toFile(outPath)
  return Math.round(statSync(outPath).size / 1024)
}

const GALLERY_W = [480, 960, 1440]
const HERO_W = [960, 1280, 1920]
const FORMATS = { avif: 45, webp: 72 }
const HERO_FORMATS = { avif: 42, webp: 65 }

mkdirSync(GALLERY_DIR, { recursive: true })

const GALLERY = [
  { key: 'aurora', title: '极光 · Aurora', alt: '蓝紫色调的分层极光抽象背景' },
  { key: 'sunset', title: '暮色 · Sunset', alt: '紫红橙渐变的暮色抽象背景' },
  { key: 'ocean', title: '深海 · Ocean', alt: '青蓝色调的海浪层抽象背景' },
  { key: 'forest', title: '林海 · Forest', alt: '深绿与亮绿交错的林间抽象背景' },
  { key: 'ember', title: '余烬 · Ember', alt: '橙红渐变的烈焰抽象背景' },
  { key: 'lavender', title: '薰衣草 · Lavender', alt: '紫丁香色调的柔和抽象背景' },
  { key: 'gold', title: '鎏金 · Gold', alt: '琥珀金色的暖调抽象背景' },
  { key: 'glacier', title: '冰川 · Glacier', alt: '蓝白相间的冰川抽象背景' },
]

console.log('▶ 生成图库图片（8 张，AVIF+WebP，3 档宽度）…')
const manifest = []
for (let i = 0; i < GALLERY.length; i++) {
  const { key, title, alt } = GALLERY[i]
  const id = `g-${String(i + 1).padStart(2, '0')}`
  const stops = PALETTES[key]
  const raw = buildArt(1920, 1080, stops, 1000 + i * 97)
  const avif = {}
  const webp = {}
  for (const w of GALLERY_W) {
    const aPath = join(GALLERY_DIR, `${id}-${w}.avif`)
    const wPath = join(GALLERY_DIR, `${id}-${w}.webp`)
    avif[w] = await encode(raw, aPath, w, 'avif', FORMATS.avif)
    webp[w] = await encode(raw, wPath, w, 'webp', FORMATS.webp)
  }
  const size = `AVIF ${webp['960']}KB`
  manifest.push({
    id,
    title,
    alt,
    width: 1440,
    height: 810,
    size,
    // 相对 URL：兼容 GitHub Pages 子路径部署（与 vite base:'./' 一致）
    avif: Object.fromEntries(Object.keys(avif).map((w) => [w, `./img/gallery/${id}-${w}.avif`])),
    webp: Object.fromEntries(Object.keys(webp).map((w) => [w, `./img/gallery/${id}-${w}.webp`])),
  })
  console.log(`  ${id} ${key.padEnd(10)} webp480=${webp['480']}KB avif480=${avif['480']}KB`)
}

console.log('▶ 生成 Hero 图片（1 张，AVIF+WebP，3 档宽度）…')
{
  const raw = buildArt(1920, 1080, PALETTES.cosmic, 4242)
  for (const w of HERO_W) {
    await encode(raw, join(IMG_DIR, `hero-${w}.avif`), w, 'avif', HERO_FORMATS.avif)
    await encode(raw, join(IMG_DIR, `hero-${w}.webp`), w, 'webp', HERO_FORMATS.webp)
  }
  console.log('  hero cosmic 1280avif=', Math.round(statSync(join(IMG_DIR, 'hero-1280.avif')).size / 1024), 'KB')
}

writeFileSync(join(ROOT, 'src', 'gallery-images.json'), JSON.stringify(manifest, null, 2))
console.log('✔ 已生成 src/gallery-images.json')
