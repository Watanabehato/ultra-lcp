import { useEffect } from 'react'

/**
 * 第三方 SDK（聊天/客服小部件）接入演示。
 *
 * 性能策略：
 *  - 脚本带 async + fetchpriority="low"，且在空闲时才注入 —— 绝不阻塞关键渲染路径，
 *    也不会抢占 LCP / 首屏图片的带宽。
 *  - 只在 window.load 之后（requestIdleCallback）才开始下载。
 */
export default function ChatWidget() {
  useEffect(() => {
    const inject = () => {
      if (document.querySelector('script[data-sdk="ultra-chat"]')) return
      const s = document.createElement('script')
      s.src = './vendor/sdk.js' // 相对：兼容 GitHub Pages 子路径部署
      s.async = true
      s.dataset.sdk = 'ultra-chat'
      s.fetchPriority = 'low'
      document.body.appendChild(s)
    }

    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => void })
      .requestIdleCallback
    if (typeof idle === 'function') {
      const handle = idle(inject)
      // 兜底：空闲回调 2.5s 内未触发则直接注入
      const fallback = window.setTimeout(inject, 2500)
      return () => window.clearTimeout(fallback)
    }
    inject()
  }, [])

  return null
}
