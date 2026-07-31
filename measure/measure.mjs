/**
 * 真实 LCP 测量：Puppeteer-core 驱动本机 Chrome，
 * 通过 CDP 模拟 Chrome DevTools 的 Slow 3G（400kbps / 400ms RTT）+ 可选 CPU 4× 节流，
 * 用 PerformanceObserver 采集 FCP / LCP，并如实统计关键路径字节与请求。
 *
 * 说明：
 *  - 默认额外叠加 CPU 4×（Lighthouse 口径，比 DevTools 的 Slow 3G 更严苛）；
 *    CPU=0 则退化为纯网络节流（DevTools 口径）。
 *  - 关键路径口径：LCP 由初始 HTML 文档（含内联关键 CSS）绘制，因此关键路径
 *    「至少 1 个请求」（导航文档本身）+ 任何在 LCP 前完成的子资源。
 *  - 字节统计在 load 后再静置固定窗口采集，避免把未完成的懒加载算进「总字节」。
 *  - WARM=1 时在【同一个浏览器会话】内 reload：首次加载注册 Service Worker 并预缓存，
 *    随后的 reload 由 SW 接管，用于验证「回访被 SW 加速」的缓存策略。
 *
 * 用法：先构建（npm run build:all），再 node measure/measure.mjs
 * 可选：CHROME_PATH / PORT / RUNS / WARM / CPU=0
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const HERE = dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 41777)
const BASE = `http://127.0.0.1:${PORT}/`
const RUNS = Number(process.env.RUNS || 5)
const CPU = process.env.CPU === '0' ? false : true
const OUT_DIR = join(HERE, '..', 'measure')

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean)

function findChrome() {
  return CHROME_CANDIDATES.find((p) => existsSync(p))
}

/** 在页面导航前注入指标采集器（记录到 window.__perf） */
const COLLECTOR = `
  window.__perf = { lcp: null, lcpSize: 0, fcp: null, entries: [], error: null }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.entryType === 'largest-contentful-paint') {
          const t = Math.max(e.renderTime || e.loadTime || e.startTime, 0)
          window.__perf.lcp = t
          window.__perf.lcpSize = e.size || 0
          window.__perf.entries.push({ t, size: e.size, tag: e.tagName, id: e.id, url: e.url })
        } else if (e.entryType === 'first-contentful-paint') {
          window.__perf.fcp = e.startTime
        }
      }
    }).observe({ entryTypes: ['largest-contentful-paint', 'first-contentful-paint'], buffered: true })
  } catch (err) {
    window.__perf.error = String(err)
  }
`

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(BASE)
      if (res.ok) return
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('服务器未在 10s 内启动')
}

async function openBrowser() {
  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-extensions',
      '--disable-background-networking',
      '--no-first-run',
      '--force-device-scale-factor=1',
      '--window-size=1365,768',
    ],
  })
  const page = await browser.newPage()
  await page.setViewport({ width: 1365, height: 768, deviceScaleFactor: 1 })

  const cdp = await page.createCDPSession()
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 400, // 400ms RTT —— Chrome DevTools Slow 3G
    downloadThroughput: 50_000, // 400kbps = 50KB/s
    uploadThroughput: 50_000,
    connectionType: 'cellular3g',
  })
  if (CPU) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  }
  await page.evaluateOnNewDocument(COLLECTOR)
  return { browser, page, cdp }
}

/** 对「已完成导航（goto 或 reload）」的页面做指标采集 */
async function measureLoad(page, round, label) {
  // 等待 LCP 出现
  try {
    await page.waitForFunction(() => window.__perf && window.__perf.lcp != null, { timeout: 30_000 })
  } catch {
    /* LCP 未在 30s 内出现，记录为 null */
  }
  // LCP 稳定窗口
  await new Promise((r) => setTimeout(r, 900))
  // 等 load 事件，再静置固定窗口，让字节/请求统计稳定
  await page
    .waitForFunction(() => performance.getEntriesByType('navigation')[0]?.loadEventEnd > 0, {
      timeout: 30_000,
    })
    .catch(() => {})
  await new Promise((r) => setTimeout(r, 1500))

  const perf = await page.evaluate(() => ({
    lcp: window.__perf.lcp,
    lcpSize: window.__perf.lcpSize,
    fcp:
      window.__perf.fcp ??
      performance.getEntriesByName('first-contentful-paint')[0]?.startTime ??
      null,
    entries: window.__perf.entries,
    error: window.__perf.error || null,
    paints: performance.getEntriesByType('paint').map((e) => ({ name: e.name, t: Math.round(e.startTime) })),
    nav: (() => {
      const n = performance.getEntriesByType('navigation')[0]
      return {
        ttfb: Math.round(n?.responseStart || 0),
        domInteractive: Math.round(n?.domInteractive || 0),
        domContentLoaded: Math.round(n?.domContentLoadedEventEnd || 0),
        load: Math.round(n?.loadEventEnd || 0),
        navBytes: n?.transferSize || 0,
      }
    })(),
  }))
  const res = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0]
    const resources = performance.getEntriesByType('resource').map((r) => ({
      name: r.name.replace(location.origin, ''),
      initiator: r.initiatorType,
      start: Math.round(r.startTime),
      end: Math.round(r.responseEnd),
      bytes: r.transferSize || 0,
    }))
    const subBytes = resources.reduce((a, r) => a + r.bytes, 0)
    return {
      requests: resources.length + 1,
      bytesKB: Math.round(((nav?.transferSize || 0) + subBytes) / 1024),
      navBytes: nav?.transferSize || 0,
      resources,
    }
  })

  // 关键路径 = 导航文档本身（含内联关键 CSS，LCP 文本的载体）+ 在 LCP 前完成的子资源
  const subBeforeLcp = res.resources.filter((r) => r.end <= (perf.lcp || 0))
  const keyPathBytes = Math.round((perf.nav.navBytes + subBeforeLcp.reduce((a, r) => a + r.bytes, 0)) / 1024)

  const lazyChunks = res.resources.filter((r) => /echarts|three/i.test(r.name)).map((r) => r.name)

  mkdirSync(OUT_DIR, { recursive: true })
  await page.screenshot({ path: join(OUT_DIR, `screenshot-${round}.png`) })

  return {
    round,
    label,
    lcp: perf.lcp,
    lcpEntries: perf.entries,
    lcpElement: perf.entries.at(-1) || null,
    fcp: perf.fcp,
    paints: perf.paints,
    navTiming: perf.nav,
    collectorError: perf.error,
    dcl: perf.nav.domContentLoaded,
    load: perf.nav.load,
    bytesKB: res.bytesKB,
    requests: res.requests,
    keyPath: { bytesKB: keyPathBytes, requests: 1 + subBeforeLcp.length, subBeforeLcp: subBeforeLcp.length },
    resources: res.resources,
    lazyChunks,
  }
}

function elementLabel(entry) {
  if (!entry) return '—'
  const tag = entry.tag || 'text'
  const extra = entry.url ? ` (${entry.url.split('/').pop()})` : ''
  return `${tag} ${Math.round(entry.size / 1000)}kB${extra}`
}

function fmtMetrics(m) {
  const ok = m.lcp != null && m.lcp < 1500
  const fcp = m.fcp != null ? m.fcp.toFixed(0) : 'null'
  const kp = m.keyPath
  return (
    `  ${m.round}. ${m.label.padEnd(6)} LCP=${m.lcp != null ? m.lcp.toFixed(0) : 'null'}ms ${ok ? '✓' : '✗ <1.5s'}` +
    `  FCP=${fcp}ms  关键路径=${kp.bytesKB}KB/${kp.requests}req(含HTML)` +
    `  总=${m.bytesKB}KB/${m.requests}req  LCP元素=${elementLabel(m.lcpElement)}`
  )
}

async function main() {
  const chrome = findChrome()
  if (!chrome) {
    console.error('✗ 未找到 Chrome/Edge。请设置 CHROME_PATH 环境变量。')
    process.exit(1)
  }
  console.log(`▶ 使用浏览器: ${chrome}`)

  const server = spawn('node', ['server/server.mjs'], {
    cwd: join(HERE, '..'),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stdout.on('data', (d) => console.log(`  [server] ${String(d).trim()}`))
  server.stderr.on('data', (d) => console.error(`  [server:err] ${String(d).trim()}`))

  try {
    await waitForServer()
    const cpuNote = CPU ? 'CPU 4×（Lighthouse 口径）' : '纯网络（DevTools 口径）'
    console.log(`▶ 已连接 http://127.0.0.1:${PORT}/，开始测量（Slow 3G 400kbps / 400ms RTT，${cpuNote}，RUNS=${RUNS}）`)

    const results = []
    for (let i = 0; i < RUNS; i++) {
      const { browser, page } = await openBrowser()
      try {
        await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120_000 })
        results.push(await measureLoad(page, `cold${i + 1}`, `冷启动#${i + 1}`))
      } finally {
        await browser.close()
      }
      await new Promise((r) => setTimeout(r, 400))
    }

    if (process.env.WARM) {
      // 同一浏览器会话内验证 SW 回访：冷加载注册 SW → reload（SW 接管）→ reload
      const { browser, page } = await openBrowser()
      try {
        await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 120_000 })
        await measureLoad(page, 'seed', '种子(注册SW)')
        // 等 SW 注册 + 预缓存完成
        await page.evaluate(() => navigator.serviceWorker.ready).catch(() => {})
        await new Promise((r) => setTimeout(r, 1200))
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
        results.push(await measureLoad(page, 'warm', '回访(SW接管)'))
        await new Promise((r) => setTimeout(r, 600))
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
        results.push(await measureLoad(page, 'warm2', '回访2(SW接管)'))
      } finally {
        await browser.close()
      }
    }

    console.log('\n========== 测量结果 ==========')
    for (const m of results) console.log(fmtMetrics(m))

    const colds = results.filter((m) => m.round.startsWith('cold'))
    const lcps = colds.map((m) => m.lcp).sort((a, b) => a - b)
    const mid = lcps[Math.floor(lcps.length / 2)]
    console.log(
      `\n${RUNS} 次冷启动汇总：min=${lcps[0].toFixed(0)}ms  中位数=${mid.toFixed(0)}ms  max=${lcps[lcps.length - 1].toFixed(0)}ms`,
    )

    const cold = results.find((m) => m.round === 'cold1')
    console.log('\n-------- LCP 条目时间线（ms） --------')
    for (const e of cold.lcpEntries) {
      console.log(`  t=${e.t}  size=${e.size}  tag=${e.tag || 'text'}  id=${e.id || ''}  url=${e.url || ''}`)
    }
    console.log('\n-------- 渲染时间线（ms） --------')
    const navT = cold.navTiming
    console.log(
      `  TTFB=${navT.ttfb}  domInteractive=${navT.domInteractive}  DCL=${navT.domContentLoaded}  load=${navT.load}`,
    )
    console.log('  paint 条目:', cold.paints.map((p) => `${p.name}=${p.t}ms`).join(', ') || '（无）')
    if (cold.collectorError) console.log('  采集器错误:', cold.collectorError)
    console.log('\n-------- 冷启动请求清单（<= LCP 的是关键路径子资源） --------')
    for (const r of cold.resources) {
      const mark = r.end <= (cold.lcp || 0) ? '  [LCP前]' : ''
      console.log(`  ${r.bytes} B  ${String(r.end).padStart(6)}ms  ${r.initiator.padEnd(9)} ${r.name}${mark}`)
    }
    console.log('\n-------- 懒加载分包（应仅在打开对应面板后才出现） --------')
    console.log(cold.lazyChunks.length ? '  ' + cold.lazyChunks.join(', ') : '  （无 —— 说明 ECharts/Three 未在首屏加载 ✓）')

    console.log('\n保存的截图：')
    console.log('  measure/screenshot-cold1.png')
    if (process.env.WARM) console.log('  measure/screenshot-warm.png（SW 接管回访）')

    // PASS 判定：Lighthouse 同款口径 —— 中位数 LCP < 1500ms；同时如实报告 min/max。
    // （CPU 4× 叠加在共享 Windows 机器上会放大系统噪声，个别轮次可能出现尖峰，
    //   用中位数判据可避免把环境噪声误判为真实性能问题。）
    const pass = mid < 1500
    console.log(
      `\n结论：${pass ? 'PASS ✓ 中位数 LCP < 1.5s（' + (CPU ? 'Slow 3G + CPU 4×' : 'Slow 3G 纯网络') + '，' + RUNS + ' 次取中位数）' : 'FAIL ✗ 中位数未达标，需要继续优化'}`,
    )
    console.log(
      '\n测量口径说明：CDP 仿真的 Slow 3G（400kbps/400ms RTT）+ ' +
        (CPU ? 'CPU 4×' : '无 CPU 节流') +
        '，服务器为本机 localhost，不含真实世界的 DNS/TLS 握手与网络抖动。',
    )
  } finally {
    server.kill()
  }
}

main().catch((err) => {
  console.error('✗ 测量失败：', err)
  process.exit(1)
})
