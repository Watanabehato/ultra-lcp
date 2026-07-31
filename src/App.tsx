import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import Gallery from './components/Gallery'
import ChatWidget from './components/ChatWidget'
import PerfBadge from './components/PerfBadge'

// 代码分割：ECharts（看板）与 Three.js（3D 场景）都只在用户真正打开对应面板时才下载。
// 两者分别被 manualChunks 拆成独立的 echarts / three 分包，见 vite.config.ts。
const Dashboard = lazy(() => import('./components/Dashboard'))
const Scene3D = lazy(() => import('./components/Scene3D'))

export type Tab = 'gallery' | 'dashboard' | 'scene'

const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: 'gallery', label: '图库', hint: '8 张高清图 · 懒加载 + AVIF/WebP srcset' },
  { id: 'dashboard', label: '数据看板', hint: 'ECharts · 按需加载' },
  { id: 'scene', label: '3D 场景', hint: 'Three.js · 按需加载' },
]

export default function App() {
  const [tab, setTab] = useState<Tab>('gallery')
  const rootRef = useRef<HTMLDivElement>(null)

  // 静态首屏导航里的 data-tab 链接与 Hero CTA，点击时驱动 React 标签页切换
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest('[data-tab]') as HTMLElement | null
      if (!el) return
      const target = el.getAttribute('data-tab') as Tab | null
      if (target && TABS.some((t) => t.id === target)) {
        setTab(target)
      }
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])

  return (
    <section id="app" className="app" ref={rootRef}>
      <div className="tabs" role="tablist" aria-label="应用功能">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className="tab-btn"
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="app__panel">
        {tab === 'gallery' && <Gallery />}
        {tab === 'dashboard' && (
          <Suspense fallback={<div className="panel-fallback">正在加载图表引擎（ECharts，按需分包）…</div>}>
            <Dashboard />
          </Suspense>
        )}
        {tab === 'scene' && (
          <Suspense fallback={<div className="panel-fallback">正在加载 WebGL 引擎（Three.js，按需分包）…</div>}>
            <Scene3D />
          </Suspense>
        )}
      </div>

      <ChatWidget />
      <PerfBadge />
    </section>
  )
}
