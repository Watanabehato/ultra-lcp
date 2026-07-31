/**
 * GitHub Pages 子路径部署验证：
 * 用一个把 dist 挂在 /ultra-lcp/ 前缀下的服务器，模拟
 * https://Watanabehato.github.io/ultra-lcp/ 的真实托管形态，
 * 在真实 Chrome + Slow 3G 下验证：
 *  1. 首页在子路径下正常渲染，无 404 资源（相对 base 生效）
 *  2. LCP 依然 < 1.5s（文本 LCP 不受子路径影响）
 *  3. Service Worker 在子路径 scope 下正常注册并接管回访
 *
 * 用法：先构建（npm run build），再 node measure/subpath.mjs
 */
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync } from 'node:fs'
import { extname, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import puppeteer from 'puppeteer-core'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const DIST = join(ROOT, 'dist')
const PORT = Number(process.env.PORT || 41779)
const PREFIX = '/ultra-lcp/'

const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((p) => p && existsSync(p))

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.avif': 'image/avif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}

/** 把 dist 挂到 /ultra-lcp/ 前缀下 */
function subpathServer() {
  return http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0])
    let rel
    if (u === '/ultra-lcp' || u === '/ultra-lcp/') rel = 'index.html'
    else if (u.startsWith(PREFIX)) rel = u.slice(PREFIX.length)
    else {
      res.writeHead(404)
      res.end('not under subpath: ' + u)
      return
    }
    const f = join(DIST, rel)
    if (!f.startsWith(DIST)) {
      res.writeHead(403)
      res.end()
      return
    }
    if (!existsSync(f)) {
      res.writeHead(404)
      res.end('missing: ' + rel)
      return
    }
    res.writeHead(200, {
      'Content-Type': MIME[extname(f)] || 'application/octet-stream',
      'Cache-Control': rel === 'index.html' ? 'no-cache' : 'public, max-age=31536000',
    })
    createReadStream(f).pipe(res)
  })
}

const COLLECTOR = `
  window.__perf = { lcp: null, entries: [] }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.entryType === 'largest-contentful-paint') {
          const t = Math.max(e.renderTime || e.loadTime || e.startTime, 0)
          window.__perf.lcp = t
          window.__perf.entries.push({ t, size: e.size, tag: e.tagName, url: e.url })
        }
      }
    }).observe({ entryTypes: ['largest-contentful-paint'], buffered: true })
  } catch (e) { window.__perf.error = String(e) }
`

async function main() {
  if (!CHROME) throw new Error('no chrome')
  const server = subpathServer()
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r))
  const BASE = `http://127.0.0.1:${PORT}${PREFIX}`

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1', '--window-size=1365,768'],
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 1365, height: 768 })
    const failed = []
    page.on('requestfailed', (r) => failed.push(r.url()))
    page.on('response', (r) => {
      if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`)
    })

    const cdp = await page.createCDPSession()
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 400,
      downloadThroughput: 50_000,
      uploadThroughput: 50_000,
      connectionType: 'cellular3g',
    })
    await page.evaluateOnNewDocument(COLLECTOR)

    // 第一次加载（冷）
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    await page.waitForFunction(() => window.__perf?.lcp != null, { timeout: 30_000 }).catch(() => {})
    await new Promise((r) => setTimeout(r, 800))
    const cold = await page.evaluate(() => ({
      lcp: window.__perf.lcp,
      entries: window.__perf.entries,
      title: document.querySelector('.hero__title')?.textContent?.trim(),
      tabCount: document.querySelectorAll('.tab-btn').length,
      base: document.baseURI,
    }))
    // 等 SW 注册
    await page.evaluate(() => navigator.serviceWorker.ready).catch(() => {})
    await new Promise((r) => setTimeout(r, 800))

    // 回访（SW 接管）
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
    await page.waitForFunction(() => window.__perf?.lcp != null, { timeout: 30_000 }).catch(() => {})
    await new Promise((r) => setTimeout(r, 800))
    const warm = await page.evaluate(async () => ({
      lcp: window.__perf.lcp,
      controller: (await navigator.serviceWorker.getRegistration()) ? !!navigator.serviceWorker.controller : false,
      swScope: (await navigator.serviceWorker.getRegistration())?.scope || null,
      transferBytes: performance
        .getEntriesByType('resource')
        .reduce((a, r) => a + (r.transferSize || 0), 0),
    }))

    mkdirSync(join(HERE), { recursive: true })
    await page.screenshot({ path: join(HERE, 'subpath-warm.png') })

    console.log('========== 子路径 /ultra-lcp/ 部署验证 ==========')
    console.log(`  页面 baseURI : ${cold.base}`)
    console.log(`  Hero 标题    : ${cold.title || '（缺失）'}`)
    console.log(`  React 挂载   : ${cold.tabCount} 个标签页`)
    console.log(`  冷启动 LCP   : ${cold.lcp != null ? cold.lcp.toFixed(0) + 'ms' : 'null'}  ${cold.lcp != null && cold.lcp < 1500 ? '✓' : '✗'}`)
    console.log(`  LCP 元素     : ${cold.entries.map((e) => `${e.tag || 'text'} ${Math.round(e.size / 1000)}kB`).join(' → ')}`)
    console.log(`  回访 LCP     : ${warm.lcp != null ? warm.lcp.toFixed(0) + 'ms' : 'null'}（SW 接管）`)
    console.log(`  SW 控制器    : ${warm.controller ? '✓ 已接管' : '✗ 未接管'}`)
    console.log(`  SW 作用域    : ${warm.swScope}`)
    console.log(`  回访网络字节 : ${(warm.transferBytes / 1024).toFixed(1)} KB（应接近 0 = 命中缓存）`)
    console.log(`  失败请求     : ${failed.length ? failed.join('; ') : '无 ✓'}`)

    const ok = cold.lcp != null && cold.lcp < 1500 && warm.controller && failed.length === 0
    console.log(`\n结论：${ok ? 'PASS ✓ 子路径部署形态下页面/LCP/SW 全部正常' : 'FAIL ✗'}`)
  } finally {
    await browser.close()
    server.close()
  }
}

main().catch((e) => {
  console.error('✗ 子路径验证失败：', e)
  process.exit(1)
})
