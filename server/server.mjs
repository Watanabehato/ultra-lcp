/**
 * UltraLCP 静态服务器（零依赖，Node 原生 http）
 *
 * 面向性能的响应头策略：
 *  - /assets/*（带内容哈希的构建产物）  → Cache-Control: public, max-age=31536000, immutable
 *  - /index.html / /                    → Cache-Control: no-cache + ETag（If-None-Match → 304 协商）
 *  - /img/* / /vendor/*                 → public, max-age=86400, stale-while-revalidate=86400
 *  - 预压缩：优先返回构建期生成的 .br / .gz，按 Accept-Encoding（含 q 值）协商，
 *    协商类响应带 Vary: Accept-Encoding，避免中间缓存把 br 体发给不支持的客户端
 *  - 首页附加 Link 预加载头（modulepreload 入口模块；hero 图由 HTML 内联 preload 负责，避免双份）
 *  - ETag 与 Link 头在启动时预计算并缓存，避免每请求重复 readFileSync + SHA-1
 *
 * 用法：PORT=41777 node server/server.mjs
 */
import http from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import crypto from 'node:crypto'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const DIST = join(HERE, '..', 'dist')
const PORT = Number(process.env.PORT || 41777)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

/* ---------- 启动时预计算 index.html 的 ETag / Link 头 ---------- */
let indexEtag = null
let indexLink = null
function computeIndexMeta() {
  const file = join(DIST, 'index.html')
  if (!existsSync(file)) return
  const buf = readFileSync(file)
  indexEtag = '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"'
  const html = buf.toString('utf8')
  const links = []
  // 入口脚本在相对 base 下形如 ./assets/index-*.js
  const entry = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1]
  if (entry) links.push('<' + entry + '>; rel=modulepreload; as=script')
  indexLink = links.join(', ')
}
computeIndexMeta()

/* ---------- 路径安全：阻止越界，且带路径分隔符边界 ---------- */
function safePath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0])
  const p = normalize(join(DIST, decoded))
  if (p !== DIST && !p.startsWith(DIST + sep)) return null
  return p
}

/* ---------- Accept-Encoding 协商：解析 token + q 值 ---------- */
function pickEncoding(accept) {
  if (!accept) return null
  const qualities = { br: 0, gzip: 0 }
  for (const item of accept.split(',')) {
    const parts = item.split(';').map((s) => s.trim())
    const token = parts.shift().toLowerCase()
    let q = 1
    for (const p of parts) {
      if (p.startsWith('q=')) {
        const parsed = parseFloat(p.slice(2))
        if (!Number.isNaN(parsed)) q = parsed
      }
    }
    if (q <= 0) continue
    if (token === '*') {
      for (const k of Object.keys(qualities)) qualities[k] = Math.max(qualities[k], q)
    } else if (Object.prototype.hasOwnProperty.call(qualities, token)) {
      qualities[token] = Math.max(qualities[token], q)
    }
  }
  if (qualities.br > 0) return 'br'
  if (qualities.gzip > 0) return 'gzip'
  return null
}

/* ---------- 非哈希文件的 ETag（小文件，启动期缓存 index 即可，其余按需） ---------- */
const etagCache = new Map()
function etagFor(filePath) {
  if (etagCache.has(filePath)) return etagCache.get(filePath)
  const etag = '"' + crypto.createHash('sha1').update(readFileSync(filePath)).digest('hex').slice(0, 16) + '"'
  etagCache.set(filePath, etag)
  return etag
}

const server = http.createServer((req, res) => {
  const start = process.hrtime.bigint()
  const urlPath = req.url === '/' ? '/index.html' : req.url.split('?')[0]
  let filePath = safePath(urlPath)
  if (!filePath) {
    res.writeHead(403)
    res.end('forbidden')
    return
  }
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, 'index.html')
  }
  if (!existsSync(filePath)) {
    res.writeHead(404)
    res.end('not found')
    return
  }

  const ext = extname(filePath).toLowerCase()
  const isHashed = urlPath.startsWith('/assets/')
  const isIndex = urlPath === '/index.html' || urlPath === '/'
  const isCacheable = urlPath.startsWith('/img/') || urlPath.startsWith('/vendor/')
  const isCompressible = ['.html', '.js', '.mjs', '.css', '.svg', '.json', '.txt'].includes(ext)

  // ---- 压缩协商（含 q 值）；协商类响应带 Vary，避免中间缓存串编码 ----
  const accept = req.headers['accept-encoding'] || ''
  const encoding = isCompressible ? pickEncoding(accept) : null
  let finalPath = filePath
  let contentEncoding = null
  if (encoding === 'br' && existsSync(filePath + '.br')) {
    finalPath = filePath + '.br'
    contentEncoding = 'br'
  } else if (encoding === 'gzip' && existsSync(filePath + '.gz')) {
    finalPath = filePath + '.gz'
    contentEncoding = 'gzip'
  }

  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': statSync(finalPath).size,
    'X-Content-Type-Options': 'nosniff',
  }
  if (isCompressible) headers['Vary'] = 'Accept-Encoding'
  if (contentEncoding) headers['Content-Encoding'] = contentEncoding

  if (isHashed) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable'
  } else if (isIndex) {
    headers['Cache-Control'] = 'no-cache'
    if (indexEtag) headers['ETag'] = indexEtag
    if (indexLink) headers['Link'] = indexLink
  } else if (isCacheable) {
    headers['Cache-Control'] = 'public, max-age=86400, stale-while-revalidate=86400'
  } else {
    // 其它非哈希文件（如 sw.js）也需要协商校验
    headers['Cache-Control'] = 'no-cache'
    headers['ETag'] = etagFor(filePath)
  }

  // ---- 条件请求：If-None-Match → 304 ----
  const inm = req.headers['if-none-match']
  if (inm && headers['ETag'] && inm.split(',').map((s) => s.trim()).includes(headers['ETag'])) {
    res.writeHead(304, { ETag: headers['ETag'], 'Cache-Control': headers['Cache-Control'] })
    res.end()
    console.log(`${req.method} ${urlPath} → 304 ${(Number(process.hrtime.bigint() - start) / 1e6).toFixed(1)}ms`)
    return
  }

  res.writeHead(200, headers)
  createReadStream(finalPath).pipe(res)

  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6
    console.log(
      `${req.method} ${urlPath} → 200 (${statSync(finalPath).size} B${contentEncoding ? ', ' + contentEncoding : ''}) ${ms.toFixed(1)}ms`,
    )
  })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`UltraLCP server → http://127.0.0.1:${PORT}   (dist: ${DIST})`)
})
