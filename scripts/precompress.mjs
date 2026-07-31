/**
 * 对 dist/ 下的文本类资产做 Brotli / Gzip 预压缩，生成 .br / .gz 文件。
 * 服务器（server/server.mjs）会优先返回与客户端 Accept-Encoding 匹配的预压缩文件。
 * 用法：node scripts/precompress.mjs
 */
import { readdirSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { dirname, join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))
const DIST = join(HERE, '..', 'dist')

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.webmanifest', '.txt', '.xml'])
const MIN_BYTES = 860 // 小于此值压缩意义不大

const files = []
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      walk(p)
    } else {
      files.push(p)
    }
  }
}

walk(DIST)
let total = 0
let count = 0
for (const f of files) {
  if (COMPRESSIBLE.has(extname(f))) {
    const size = statSync(f).size
    if (size < MIN_BYTES) continue
    const buf = readFileSync(f)
    const br = brotliCompressSync(buf, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } })
    const gz = gzipSync(buf, { level: 9 })
    writeFileSync(`${f}.br`, br)
    writeFileSync(`${f}.gz`, gz)
    total += br.length
    count++
  }
}
console.log(`✔ 预压缩完成：${count} 个文件，Brotli 共 ${(total / 1024).toFixed(1)} KB`)
