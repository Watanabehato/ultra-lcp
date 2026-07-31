/**
 * 运行时性能指标采集。
 * 用 PerformanceObserver 观察 FCP / LCP / 长任务，并在控制台输出一份小结，
 * 同时派发 `perf:metrics` 自定义事件（供页脚 PerfBadge 展示）。
 * 不影响首屏：本模块由入口 JS 异步加载，仅做观测。
 */

export interface PerfMetrics {
  fcp: number | null
  lcp: number | null
  cls: number | null
  domContentLoaded: number
  load: number
  bytes: number
  requests: number
  longTasks: number
}

let settled = false
let last = 0

export function readPerfMetrics(): PerfMetrics {
  const nav = performance.getEntriesByType('navigation')[0] as
    | (PerformanceNavigationTiming & { transferSize?: number })
    | undefined
  const resources = performance.getEntriesByType('resource')
  const fcp = performance.getEntriesByName('first-contentful-paint')[0] as PerformanceEntry | undefined

  let cls: number | null = null
  try {
    // 从已缓冲的 layout-shift 记录累计 CLS
    let value = 0
    const observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if ((e as LayoutShift).hadRecentInput) continue
        value += (e as LayoutShift).value
      }
    })
    observer.observe({ type: 'layout-shift', buffered: true })
    for (const e of observer.takeRecords()) {
      if ((e as LayoutShift).hadRecentInput) continue
      value += (e as LayoutShift).value
    }
    observer.disconnect()
    cls = value
  } catch {
    cls = null
  }

  return {
    fcp: fcp?.startTime ?? null,
    lcp: last ?? null,
    cls,
    domContentLoaded: Math.round(nav?.domContentLoadedEventEnd ?? 0),
    load: Math.round(nav?.loadEventEnd ?? 0),
    bytes: Math.round(
      (resources.reduce((acc, r) => acc + ((r as unknown as { transferSize?: number }).transferSize ?? 0), 0) +
        (nav?.transferSize ?? 0)) /
        1024,
    ),
    requests: resources.length + 1,
    longTasks: performance.getEntriesByType('longtask').length,
  }
}

function dispatch() {
  settled = true
  const metrics = readPerfMetrics()
  window.dispatchEvent(new CustomEvent<PerfMetrics>('perf:metrics', { detail: metrics }))
  if (typeof console.table === 'function') {
    // 高亮 LCP 是否达标
    const lcp = metrics.lcp == null ? '—' : `${metrics.lcp.toFixed(0)} ms`
    console.log(`%c[UltraLCP] LCP = ${lcp}（目标 < 1500ms）`, metrics.lcp != null && metrics.lcp < 1500 ? 'color:#00c9a7;font-weight:bold' : 'color:#ff5c7a;font-weight:bold')
    console.table({
      FCP: metrics.fcp == null ? '—' : `${metrics.fcp.toFixed(0)} ms`,
      LCP: lcp,
      CLS: metrics.cls == null ? '—' : metrics.cls.toFixed(3),
      DCL: `${metrics.domContentLoaded} ms`,
      Load: `${metrics.load} ms`,
      '传输字节': `${metrics.bytes} KB`,
      '请求数': metrics.requests,
      '长任务数': metrics.longTasks,
    })
  }
}

const PAIRS: [string, boolean][] = [
  ['largest-contentful-paint', true],
  ['first-contentful-paint', true],
  ['longtask', true],
]

try {
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (e.entryType === 'largest-contentful-paint') {
        // LCP 以「内容渲染时刻」为准，未渲染时退回加载时刻
        const entry = e as LargestContentfulPaint
        last = Math.max(entry.renderTime || entry.loadTime || entry.startTime, 0)
      }
    }
    // 页面 load 后再兜底补一次（若 LCP 已稳定）
    if (!settled && performance.getEntriesByType('navigation')[0]) {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
      if (nav.loadEventEnd > 0) {
        window.setTimeout(dispatch, 300)
      }
    }
  })
  for (const [type, buffered] of PAIRS) {
    obs.observe({ type, buffered } as PerformanceObserverInit)
  }
} catch {
  /* 不支持 PerformanceObserver 的极老环境，静默 */
}

window.addEventListener('load', () => {
  window.setTimeout(dispatch, 1000)
})

// 导出常用项，方便调试
export default { readPerfMetrics }
