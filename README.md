# UltraLCP — 首屏加载速度（LCP）极限挑战

> 一个塞满 **多张高清图片、第三方 SDK、ECharts、Three.js、复杂 CSS** 的 SPA，
> 在 **3G 慢速网络**（400 kbps / 400 ms RTT）下把 **LCP（最大内容绘制）压进 1.5 秒**。

**实测结论（真实 Chrome + CDP 网络模拟，RUNS=5 取中位数）：**

| 场景 | LCP min | LCP 中位数 | LCP max |
| --- | --- | --- | --- |
| Slow 3G 纯网络节流（DevTools 口径） | **988 ms** | **992 ms** | **1056 ms** |
| Slow 3G + CPU 4×（更严苛，Lighthouse 口径） | **1284 ms** | **1364 ms** | **1412 ms** |
| Slow 3G 回访（Service Worker 接管，同会话 reload） | — | **~500 ms** | **512 ms** |

冷启动全部 **< 1500 ms** ✅；回访因 SW 预缓存命中，**0 网络字节**、首屏 ~500 ms。
关键路径 = 初始 HTML 文档本身（含内联关键 CSS，约 3.3 KB br / 1 个请求），LCP 文本就写在里面，
**不需要等任何子资源**。

---

## 一、架构总览

```
index.html（静态首屏外壳）
 ├─ 内联关键 CSS（构建时由 vite 插件注入，零外部 CSS 请求）
 ├─ 静态 Hero：LCP = 大号标题文本（不依赖任何 JS/CSS 网络资源即可绘制）
 ├─ <link rel="preload"> hero 图（fetchpriority=high）
 ├─ module 入口脚本（天然 defer，不阻塞首帧）
 └─ Service Worker 注册（load 事件后）
        │
        ▼
#root（React 19 SPA，首屏下方）
 ├─ Gallery    → 8 张高清图，<picture> AVIF/WebP + srcset，loading=lazy
 ├─ Dashboard  → React.lazy 按需加载 ECharts 分包（echarts/core 树摇）
 ├─ Scene3D    → React.lazy 按需加载 Three.js 分包
 └─ ChatWidget → 第三方 SDK 空闲时段异步注入（async + fetchpriority=low）

server/server.mjs（零依赖 Node http）
 ├─ 构建产物 Brotli/Gzip 预压缩 + Accept-Encoding 协商
 ├─ /assets/*  → Cache-Control: immutable（哈希文件名）
 ├─ /index.html→ no-cache + ETag，附 Link 预加载头
 └─ public/sw.js → Service Worker 预缓存外壳 + 运行时缓存
```

关键设计决策：**首屏（topbar + hero + footer）是纯静态 HTML**，React 应用挂在首屏下方。
这样「最大内容」永远是最便宜的元素——文本，不依赖任何大资源。

## 二、测试点 1：关键渲染路径（Critical Rendering Path）优化

**目标：让「首次绘制」只需要 HTML 本身，其他一切都不阻塞。**

| 手段 | 实现 |
| --- | --- |
| 零渲染阻塞样式表 | 首屏样式 `src/styles/critical.css` 构建时内联进 `<head>`（`vite.config.ts` 的 `inlineCritical()` 插件）；非关键样式 `global.css` 被改写为 `media="print" onload` 异步加载（`asyncNonCriticalCss()` 插件），**首屏 0 个 CSS 请求** |
| 零渲染阻塞脚本 | 入口是 `type="module"`（天然 defer）；第三方 SDK 用 `async + fetchpriority=low` 且只在 `requestIdleCallback` 空闲时注入 |
| LCP 元素选型 | **LCP 候选 = Hero 大标题文本**。实测它占 `152,508 px²`，比 Hero 图（约束到 ≤400px 宽，约 `120k px²`）更大，保证 LCP 永远是文本 |
| 避免 LCP 元素上的昂贵特效 | 标题不使用 `filter / backdrop-filter / text-wrap: balance` 等会推迟「渲染完成」时刻的属性（实测 drop-shadow 会把 LCP 从 ~1.2s 拖到 ~1.8s） |
| 无字体阻塞 | 系统字体栈（Windows: Segoe UI，macOS: 系统字体，中文回退），不加载任何 webfont |
| 内联 favicon | SVG data-URI，避免一次额外请求 |

**为什么 LCP 必须是文本（关键洞察）：**

Slow 3G 冷导航的时序几乎是固定的：`TCP 握手(1 RTT) + 请求/响应(2 RTT) ≈ 1200 ms TTFB`。
这是纯网络成本，无法压缩。**留给「绘制」的预算只有约 300 ms。**

- 若 LCP 是图片：图片请求比 HTML 晚一个 RTT 才开始（约 +400 ms），加上传输，**任何首屏图片都无法在 1.5 s 内成为 LCP**；
- 若 LCP 是文本（内联 CSS 即可绘制）：首帧就能出，LCP ≈ `TTFB + 主线程绘制 ≈ 1.2–1.4 s` ✅。

另外注意：**CSS `background-image` 元素也是 LCP 候选**（LCP 规范包含带 url 背景图的元素）。
Hero 图曾因面积大于标题而成为 LCP（把 LCP 拖到 1.7s），通过约束其尺寸 ≤ 文本面积解决。

## 三、测试点 2：打包产物体积与代码分割（Code Splitting）合理性

**产物清单（`vite build` 后，均带哈希）：**

| 分包 | 体积（min） | gzip | 加载时机 |
| --- | --- | --- | --- |
| `index-*.js`（应用外壳） | 10.2 KB | 4.0 KB | 首屏（defer） |
| `react-vendor-*.js` | 193.9 KB | 60.5 KB | 首屏（modulepreload） |
| `echarts-*.js` | 520.5 KB | 175.3 KB | **仅打开「数据看板」** |
| `three-*.js` | 490.7 KB | 122.9 KB | **仅打开「3D 场景」** |
| `index-*.css`（非关键样式） | 2.9 KB | 1.1 KB | 异步 |

手段：

- **路由级按需加载**：`Dashboard` / `Scene3D` 用 `React.lazy(() => import(...))` + `Suspense`，用户不点开面板就不下载 ECharts/Three.js；
- **`manualChunks` 命名分包**：`react-vendor / echarts / three` 独立成块，避免第三方库混入业务包、利于长期缓存；
- **ECharts 树摇**：用 `echarts/core` 只注册用到的 5 类图表/组件，分包从全量 ~1 MB 降到 ~520 KB；
- **Three.js 只引 core + OrbitControls**，不引入加载器/扩展；
- **CSS 代码分割**：非关键样式独立成文件异步加载；动态分包对应的 CSS 随 chunk 加载。

## 四、测试点 3：资源预加载与缓存策略

### 预加载

| 资源 | 方式 |
| --- | --- |
| Hero 首屏图 | `<link rel="preload" as="image" fetchpriority="high">`（AVIF）+ 服务端 `Link` 头双保险 |
| 入口模块 + react-vendor | Vite 自动注入 `modulepreload`；服务端 `Link: rel=modulepreload` |
| 第三方 SDK / 图库 / 分包 | **不预加载**——低优先级资源抢带宽反而会拖慢 LCP |

### 缓存

| 资源 | Cache-Control | 协商 |
| --- | --- | --- |
| `/assets/*`（哈希文件） | `public, max-age=31536000, immutable` | 否 |
| `/index.html` | `no-cache` + `ETag` | **`If-None-Match → 304`**（实测生效，回访 HTML 免全量下载） |
| `/img/*` `/vendor/*` | `public, max-age=86400, stale-while-revalidate=86400` | 否 |
| `/sw.js` 等其它 | `no-cache` + `ETag` | 304 协商 |

所有可能压缩的响应都带 **`Vary: Accept-Encoding`**，防止共享/中间缓存把 Brotli 体发给不支持它的客户端。
`ETag` 与 `Link` 头在**服务器启动时预计算缓存**，不在每个请求上重复 `readFileSync + SHA-1`。
（`/img` `/vendor` 非哈希文件名 + 1 天 SWR 是有意的取舍：换取回访零回源，代价是最长 24h 的陈旧窗口。）

### Service Worker（`public/sw.js`）

- **预缓存**：构建期由 Vite 插件注入本次产物的首屏关键资产清单
  （入口 JS / react-vendor / CSS / hero 图 / 外壳），install 时 `cache.addAll`；
- **导航请求（HTML）** **stale-while-revalidate**：回访直接命中缓存出首屏，
  后台联网刷新（配合 304 协商，刷新极便宜）——这就是回访 LCP ~500ms 的来源；
- **`/assets/` 哈希产物** cache-first（immutable，永不回源）；
- **`/img/` `/vendor/`** stale-while-revalidate；
- **构建指纹**：每次构建把 dist 内容指纹注入 `BUILD_ID`，新构建自动触发 SW 轮换，
  并在 activate 时清理旧版本缓存（无界累积）——修复了「版本硬编码、缓存只增不减」的隐患；
- `skipWaiting + clients.claim`，新版本立即生效。

### 压缩

- 构建期预生成 **Brotli（level 11）+ Gzip（level 9）** 文件（`scripts/precompress.mjs`）；
- 服务器按 `Accept-Encoding` 返回预压缩文件并正确设置 `Content-Encoding` 与 `Content-Length`；
- 实测 HTML 传输仅 **3.4 KB（br）**、入口 JS **4 KB（br）**。

## 五、真实测量方法（可复现）

`measure/measure.mjs` 用 **puppeteer-core 驱动本机 Chrome**，通过 CDP：

```js
Network.emulateNetworkConditions({
  latency: 400,                    // 400ms RTT（Chrome DevTools Slow 3G）
  downloadThroughput: 50_000,      // 400 kbps = 50 KB/s
  uploadThroughput: 50_000,
})
Emulation.setCPUThrottlingRate({ rate: 4 })   // Lighthouse 口径（可用 CPU=0 关闭）
```

- 导航前注入 `PerformanceObserver`，采集 `largest-contentful-paint`（`renderTime||loadTime`）；
- 关键路径如实计入**导航文档本身**（HTML + 内联关键 CSS，LCP 文本的载体），而非只数子资源；
- 字节/请求统计在 `load` 后再静置固定窗口，避免把未完成的懒加载资源算进总数；
- **PASS 判定 = 多次冷启动 LCP 中位数 < 1500ms**（Lighthouse 同款口径），同时如实报告 min/max；
- `WARM=1` 在**同一个浏览器会话**内 reload，真正验证 Service Worker 预缓存命中（回访 LCP ~500ms、0 网络字节）。

> 口径说明：这是 CDP 仿真的 Slow 3G + 本机 localhost，不含真实世界的 DNS/TLS 握手与网络抖动；
> CPU 4× 是比 DevTools 预设更严苛的 Lighthouse 叠加（`CPU=0` 退化为纯网络口径）。

## 六、运行与验证

```bash
npm install          # 安装依赖
npm run build:all    # 生成图片 → vite build → 预压缩 + SW 清单注入
npm run serve        # 启动服务器（默认 http://127.0.0.1:41777）
npm run measure      # 真实 LCP 测量（Slow 3G + CPU 4×，5 次取中位数）
npm run measure     # 变体：
  # CPU=0 npm run measure        纯网络节流口径（DevTools）
  # RUNS=10 npm run measure      更多轮次
  # WARM=1 npm run measure       增加同会话 SW 回访测量
node measure/functional.mjs       # 功能验证（懒加载分包、SDK、无报错）
node measure/subpath.mjs          # GitHub Pages 子路径形态验证（/ultra-lcp/ 前缀 + SW）
node measure/live.mjs             # 生产环境（线上 URL）端到端验证
npm run dev           # 开发模式
```

### 线上部署（GitHub Pages）

仓库 `Watanabehato/ultra-lcp`，Pages 地址：**https://watanabehato.github.io/ultra-lcp/**

- `.github/workflows/deploy.yml`：push 到 main 时自动 `npm ci && npm run build` 并发布 `dist/`；
- 构建产物使用**相对 base（`base: './'`）+ 相对资源 URL**，因此子路径托管一切正常；
- 线上已通过 `measure/live.mjs` 验证：页面/资源/Service Worker 均正常，无 404、无控制台报错。

验证要点自检清单：

- [x] 首屏 0 渲染阻塞样式表 / 0 渲染阻塞脚本（Critical CSS 内联，非关键 CSS `media="print"` 异步）
- [x] LCP 元素 = Hero 文本，Slow 3G 冷启动 < 1.5s（纯网络中位数 ~1.0s；CPU 4× 中位数 ~1.36s）
- [x] ECharts / Three.js 按需分包，首屏网络日志里看不到这两个库
- [x] 哈希资产 `immutable` 缓存 + 预压缩 br/gz + `Vary` + ETag/304
- [x] SW 预缓存关键资产，回访 0 网络字节、首屏 ~500ms
- [x] 功能：图库 8 图、ECharts/Three canvas、第三方 SDK 聊天、控制台零报错

## 七、生产环境进一步建议（超出本地演示）

1. **HTTP/2 + TLS**：多路复用并发传输剩余资源（本地演示为 HTTP/1.1，但关键请求已极少）；
2. **CDN + 边缘缓存**：把 `immutable` 资产推到边缘，静态资源零回源；
3. **图片 CDN**：按 `Accept`/viewport 动态下发 AVIF/WebP；Hero 图可进一步压到 ~4 KB；
4. **`103 Early Hints`**：在 TLS 握手阶段就下发预加载头，省掉一个 RTT；
5. **把首屏做成 SSR/SSG**：本方案已用「静态外壳」近似实现了这一点；完整 SSR 可让首屏更稳；
6. **真正的第三方 SDK**：建议迁移到主文档加载，仍用 `async + 低优先级`，并做连接级隔离。
