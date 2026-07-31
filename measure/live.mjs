/**
 * 生产环境（GitHub Pages）端到端验证：真实 Chrome 打开线上 URL，
 * 确认页面渲染、LCP、资源、Service Worker 一切正常。
 * 用法：node measure/live.mjs [URL]
 */
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const URL = process.argv[2] || 'https://watanabehato.github.io/ultra-lcp/'
const HERE = dirname(fileURLToPath(import.meta.url))
const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((p) => p && existsSync(p))

const COLLECTOR = `
  window.__perf = { lcp: null, entries: [] }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.entryType === 'largest-contentful-paint') {
          window.__perf.lcp = Math.max(e.renderTime || e.loadTime || e.startTime, 0)
          window.__perf.entries.push({ t: window.__perf.lcp, size: e.size, tag: e.tagName })
        }
      }
    }).observe({ entryTypes: ['largest-contentful-paint'], buffered: true })
  } catch (e) { window.__perf.error = String(e) }
`

async function main() {
  if (!CHROME) throw new Error('no chrome')
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1', '--window-size=1365,768'],
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 1365, height: 768 })
    const failed = []
    const errors = []
    page.on('requestfailed', (r) => failed.push(r.url()))
    page.on('response', (r) => r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.evaluateOnNewDocument(COLLECTOR)

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.waitForFunction(() => window.__perf?.lcp != null, { timeout: 20_000 }).catch(() => {})
    await new Promise((r) => setTimeout(r, 800))
    const cold = await page.evaluate(() => ({
      lcp: window.__perf.lcp,
      lcpTag: window.__perf.entries.at(-1)?.tag,
      title: document.querySelector('.hero__title')?.textContent?.trim(),
      tabs: document.querySelectorAll('.tab-btn').length,
      base: document.baseURI,
      swRegistrable: 'serviceWorker' in navigator,
    }))

    await page.evaluate(() => navigator.serviceWorker.ready).catch(() => {})
    await new Promise((r) => setTimeout(r, 500))
    const sw = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration()
      return { scope: reg?.scope || null, controlling: !!navigator.serviceWorker.controller }
    })

    console.log(`URL       : ${URL}`)
    console.log(`Hero 标题 : ${cold.title || '（缺失）'}`)
    console.log(`React     : ${cold.tabs} 个标签页`)
    console.log(`LCP       : ${cold.lcp != null ? cold.lcp.toFixed(0) + 'ms（真实网络，未节流）' : 'null'} 元素=${cold.lcpTag || 'text'}`)
    console.log(`SW 作用域 : ${sw.scope}  控制器=${sw.controlling ? '✓' : '✗'}`)
    console.log(`失败请求  : ${failed.length ? failed.join('; ') : '无 ✓'}`)
    console.log(`控制台错误: ${errors.length ? errors.join('; ').slice(0, 200) : '无 ✓'}`)
    const ok = cold.lcp != null && failed.length === 0 && errors.length === 0
    console.log(`\n结论：${ok ? 'PASS ✓ 生产环境端到端正常' : 'FAIL ✗'}`)
  } finally {
    await browser.close()
  }
}

main().catch((e) => {
  console.error('✗ 线上验证失败：', e)
  process.exit(1)
})
