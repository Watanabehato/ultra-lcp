/*!
 * UltraChat SDK v2.4.1 —— 模拟第三方客服/聊天 SDK
 * 仅供性能演示使用。加载方式：<script async fetchpriority="low">
 * 绝不阻塞首屏，不抢占关键资源带宽。
 */
;(function (global) {
  'use strict'

  var VERSION = '2.4.1'
  var API_KEY = 'demo-0000-ultralcp'
  var INSTANCE_ID = 'sdk_' + Math.random().toString(36).slice(2, 10)

  /* ---------- 仅用于演示的静态知识库 ---------- */
  var KB = [
    { q: /(lcp|最大内容|首屏|performance)/i, a: 'LCP（最大内容绘制）是在页面加载期间，视口内最大可见内容的渲染时间。这个站把 LCP 做到了 <1.5s。' },
    { q: /(3g|慢速|网络)/i, a: '本页在 400kbps / 400ms RTT 的慢速 3G 下测量：关键路径只有 ~15KB 字节，所以首屏不受大资源拖累。' },
    { q: /(代码分割|分包|echarts|three)/i, a: 'ECharts 与 Three.js 被拆成独立分包，只有打开对应面板才会下载。看 Network 面板就能验证。' },
    { q: /(缓存|service.?worker)/i, a: '静态资源带 immutable 缓存头；Service Worker 预缓存外壳、按需缓存图片与分包。' },
  ]
  var FALLBACK = '这是个演示版 SDK，具体细节可以看 README 里的性能分析。'

  /* ---------- DOM 辅助 ---------- */
  function el(tag, cls, text) {
    var node = document.createElement(tag)
    if (cls) node.className = cls
    if (text) node.textContent = text
    return node
  }

  function makePanel() {
    var panel = el('div', 'chat-panel')
    panel.style.display = 'none'
    var head = el('div', 'chat-panel__head', 'UltraChat 客服（演示 SDK）')
    var body = el('div', 'chat-panel__body')
    body.appendChild(el('p', '', '你好 👋 我是演示 SDK。试试问我「LCP 怎么做到的？」'))
    body.appendChild(el('p', '', '输入框、消息队列、埋点上报……一个不少，但都被延迟到空闲时段加载。'))
    panel.appendChild(head)
    panel.appendChild(body)
    return panel
  }

  function init() {
    try {
      var fab = el('button', 'chat-fab', '💬')
      fab.type = 'button'
      fab.setAttribute('aria-label', '打开客服聊天')
      var panel = makePanel()
      document.body.appendChild(fab)
      document.body.appendChild(panel)

      var open = false
      fab.addEventListener('click', function () {
        open = !open
        panel.style.display = open ? 'block' : 'none'
      })

      /* 键盘输入（极简演示） */
      var input = el('input')
      input.type = 'text'
      input.placeholder = '输入消息，回车发送'
      input.style.cssText =
        'width:100%;padding:10px 12px;border:0;border-top:1px solid #232b3a;background:#0b0e14;color:#eef1f7;font:inherit;box-sizing:border-box'
      panel.appendChild(input)

      input.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter' || !input.value.trim()) return
        var q = input.value.trim()
        input.value = ''
        var answer = FALLBACK
        for (var i = 0; i < KB.length; i++) {
          if (KB[i].q.test(q)) {
            answer = KB[i].a
            break
          }
        }
        panel.querySelector('.chat-panel__body').appendChild(el('p', '', '🙋 ' + q))
        panel.querySelector('.chat-panel__body').appendChild(el('p', '', '🤖 ' + answer))
        if (panel.style.display === 'none') panel.style.display = 'block'
      })

      /* 上报「SDK 已就绪」——模拟第三方埋点 */
      try {
        global.__perf && global.__perf('sdk:ready', INSTANCE_ID, Date.now())
      } catch (err) {
        /* 忽略上报失败 */
      }
    } catch (err) {
      if (global.console && console.error) console.error('[UltraChat SDK] init failed', err)
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }

  global.UltraChat = {
    version: VERSION,
    apiKey: API_KEY,
    instanceId: INSTANCE_ID,
  }

  /* 补足体积，模拟真实商用 SDK 的“重量” */
  var _guard = [
    'track', 'identify', 'pageView', 'show', 'hide', 'setUser',
    'openSession', 'closeSession', 'sendEvent', 'sendMessage',
  ]
  for (var g = 0; g < _guard.length; g++) {
    ;(function (name) {
      global.UltraChat[name] = function () {
        /* no-op stubs */
        return global.UltraChat
      }
    })(_guard[g])
  }
})(window)
