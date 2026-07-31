import { useEffect, useState } from 'react'
import type { PerfMetrics } from '../perf/report'

/** 页脚性能徽章：实时展示实测 FCP / LCP，方便肉眼验收挑战结果。 */
export default function PerfBadge() {
  const [metrics, setMetrics] = useState<PerfMetrics | null>(null)

  useEffect(() => {
    const onMetrics = (e: Event) => setMetrics((e as CustomEvent<PerfMetrics>).detail)
    window.addEventListener('perf:metrics', onMetrics)
    return () => window.removeEventListener('perf:metrics', onMetrics)
  }, [])

  const lcp = metrics?.lcp
  const ok = lcp != null && lcp < 1500
  const visible = lcp != null ? 'true' : 'false'

  return (
    <aside className="perf-badge" data-visible={visible} aria-label="实时性能指标">
      <span>
        FCP <strong>{metrics?.fcp != null ? `${metrics.fcp.toFixed(0)}ms` : '—'}</strong>
      </span>
      <span>
        LCP{' '}
        <strong className={ok ? 'ok' : 'bad'}>{lcp != null ? `${lcp.toFixed(0)}ms` : '…'}</strong>
      </span>
      <span className={ok ? 'ok' : 'bad'}>{ok ? '✓ < 1.5s' : '✗'}</span>
    </aside>
  )
}
