/**
 * 功能验证：确认 SPA 在构建产物下真实可用。
 *  - 静态 Hero 与 LCP 文本渲染
 *  - React 挂载（标签页出现）
 *  - 图库图片真实加载（naturalWidth>0）
 *  - 切换到「数据看板」→ 按需加载 echarts 分包并渲染 canvas
 *  - 切换到「3D 场景」→ 按需加载 three 分包并渲染 canvas
 *  - 第三方 SDK 空闲注入聊天按钮
 *  - 控制台无错误
 *
 * 用法：node measure/functional.mjs   （需先 build）
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const HERE = dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 41778)
const BASE = `http://127.0.0.1:${PORT}/`

const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((p) => p && existsSync(p))

const steps = []
function check(name, ok, extra = '') {
  steps.push({ name, ok, extra })
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? '  — ' + extra : ''}`)
}

async function waitServer() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(BASE)
      if (r.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('server not up')
}

async function main() {
  if (!CHROME) throw new Error('no chrome')
  const server = spawn('node', ['server/server.mjs'], {
    cwd: join(HERE, '..'),
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  })
  try {
    await waitServer()
    const browser = await puppeteer.launch({
      executablePath: CHROME,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1', '--window-size=1365,768'],
    })
    try {
      const page = await browser.newPage()
      await page.setViewport({ width: 1365, height: 768 })
      const consoleErrors = []
      page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()))
      page.on('pageerror', (e) => consoleErrors.push(String(e)))

      await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 60000 })

      // 1. 静态 Hero
      const heroTitle = await page.$eval('.hero__title', (el) => el.textContent.trim()).catch(() => null)
      check('静态 Hero 标题渲染', !!heroTitle, heroTitle || '')
      const heroImgLoaded = await page.evaluate(() => {
        const el = document.querySelector('.hero__media')
        const style = getComputedStyle(el)
        return style.backgroundImage.includes('url(')
      })
      check('Hero 背景图样式生效（image-set）', heroImgLoaded)

      // 2. React 挂载
      const tabs = await page.$$('.tab-btn').then((els) => els.length).catch(() => 0)
      check('React 挂载（标签页出现）', tabs >= 3, `${tabs} 个标签`)

      // 3. 图库
      await new Promise((r) => setTimeout(r, 1500))
      const imgInfo = await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll('.gallery__item img')]
        await Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = r; i.onerror = r }))))
        return imgs.map((i) => ({ w: i.naturalWidth, loaded: i.complete && i.naturalWidth > 0 }))
      })
      const loadedCount = imgInfo.filter((i) => i.loaded).length
      check('图库高清图加载（naturalWidth>0）', loadedCount >= 6, `${loadedCount}/${imgInfo.length} 张`)

      // 4. ECharts 按需加载
      const chunksBefore = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name))
      await page.click('.tab-btn:nth-child(2)')
      await page.waitForSelector('.chart canvas', { timeout: 30000 })
      const chunksAfterDash = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name))
      const echartsChunk = chunksAfterDash.find((n) => n.includes('echarts'))
      check('切到看板 → echarts 分包按需加载', !!echartsChunk, echartsChunk?.split('/').pop() || '')
      const dashCanvas = await page.$('.chart canvas')
      check('ECharts canvas 渲染', !!dashCanvas)

      // 5. Three.js 按需加载
      await page.click('.tab-btn:nth-child(3)')
      await page.waitForSelector('.scene canvas', { timeout: 30000 })
      const chunksAfter3d = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name))
      const threeChunk = chunksAfter3d.find((n) => n.includes('three'))
      check('切到 3D → three 分包按需加载', !!threeChunk, threeChunk?.split('/').pop() || '')
      const threeCanvas = await page.$('.scene canvas')
      check('Three.js WebGL canvas 渲染', !!threeCanvas)

      // 6. 第三方 SDK 注入
      await new Promise((r) => setTimeout(r, 4000))
      const fab = await page.$('.chat-fab')
      check('第三方 SDK 聊天按钮注入（空闲后）', !!fab)

      // 7. 控制台错误
      check('无控制台错误', consoleErrors.length === 0, consoleErrors.join('; ').slice(0, 200))

      await page.screenshot({ path: join(HERE, 'functional.png'), fullPage: true })
    } finally {
      await browser.close()
    }
  } finally {
    server.kill()
  }
}

main().catch((e) => {
  console.error('✗ 功能验证失败：', e)
  process.exit(1)
})
