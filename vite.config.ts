import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import crypto from 'node:crypto'

/**
 * 1) inline-critical-css
 *    - 构建时把 src/styles/critical.css 用 esbuild 压缩去注释后内联进 index.html 的
 *      <style id="critical-css">，首屏渲染零外部 CSS 请求，且关键字节最小化。
 *    - 首屏之外的全部样式（global.css，由 Vite 提取为独立 CSS 文件）在构建后
 *      被改写为 async 加载（media="print" 技巧），不阻塞关键渲染路径。
 */
function inlineCritical(): Plugin {
  let critical = ''
  return {
    name: 'ultra-lcp:inline-critical',
    apply: 'build',
    enforce: 'pre',
    async buildStart() {
      const raw = readFileSync('src/styles/critical.css', 'utf8')
      try {
        const { transform } = await import('esbuild')
        const r = await transform(raw, { loader: 'css', minify: true })
        critical = r.code
      } catch {
        critical = raw // 降级：直接内联未压缩版本
      }
    },
    transformIndexHtml(html: string) {
      return html.replace(
        '<!--@critical-css-->',
        `<style id="critical-css" data-inline="critical">${critical}</style>`,
      )
    },
  }
}

/**
 * 构建后把 Vite 注入的渲染阻塞 <link rel="stylesheet"> 改为 async（media="print" 交换法）。
 * 注：非关键 CSS 与 React 首次渲染之间存在竞态（若 React 在 CSS 切回 all 之前渲染，
 * 首屏下方会有短暂无样式闪烁）。实测中 async CSS（~1.1KB gz）几乎总是先于
 * react-vendor（~60KB gz）加载完成，竞态影响可忽略，且只影响折叠区、不影响 LCP —— 有意取舍。
 */
function asyncNonCriticalCss(): Plugin {
  return {
    name: 'ultra-lcp:async-css',
    apply: 'build',
    closeBundle() {
      const file = 'dist/index.html'
      let html: string
      try {
        html = readFileSync(file, 'utf8')
      } catch {
        return // 没有产出 index.html 时静默跳过
      }
      html = html.replace(
        /<link\b(?![^>]*rel="(?:modulepreload|preload)")[^>]*rel="stylesheet"[^>]*>/gi,
        (linkTag) => {
          const href = linkTag.match(/href="([^"]+)"/i)?.[1]
          if (!href) return linkTag
          return (
            `<link rel="stylesheet" href="${href}" media="print" onload="this.media='all'" fetchpriority="low">` +
            `<noscript><link rel="stylesheet" href="${href}"></noscript>`
          )
        },
      )
      writeFileSync(file, html)
    },
  }
}

/**
 * 构建后把本次产物的关键资产清单 + 构建指纹注入 dist/sw.js：
 *  - PRECACHE  = 首屏关键资源（入口 JS / react-vendor / CSS / hero 图 / 外壳）
 *  - BUILD_ID  = 整个 dist 的内容指纹，任何资源更新都会触发 SW 轮换并清理旧缓存
 */
function injectSWManifest(): Plugin {
  return {
    name: 'ultra-lcp:sw-manifest',
    apply: 'build',
    closeBundle() {
      const swPath = 'dist/sw.js'
      if (!existsSync(swPath)) return
      let sw = readFileSync(swPath, 'utf8')

      // 扫描 dist/index.html 里引用的首屏关键资产（相对 base 下是 ./assets/... 等）
      let html = ''
      try {
        html = readFileSync('dist/index.html', 'utf8')
      } catch {
        /* ignore */
      }
      const urls = new Set(['./', './index.html', './sw.js'])
      for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
        const u = m[1]
        if (
          u.startsWith('./assets/') ||
          u.startsWith('/assets/') ||
          u.startsWith('./img/hero') ||
          u.startsWith('/img/hero')
        ) {
          urls.add(u)
        }
      }

      // dist 内容指纹：遍历所有文件（名称 + 内容哈希）
      const h = crypto.createHash('sha1')
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name)
          if (statSync(p).isDirectory()) walk(p)
          else {
            h.update(p)
            h.update(readFileSync(p))
          }
        }
      }
      walk('dist')
      const buildId = h.digest('hex').slice(0, 10)

      // BUILD_ID 用「带引号 token」替换；PRECACHE 用「锚定到 const 声明行」的正则替换，
      // 避免 String.replace 只命中注释里的第一处 token、留下代码行裸 token 的坑。
      sw = sw.replace("'__ULTRA_LCP_BUILD__'", `'${buildId}'`)
      sw = sw.replace(
        /const PRECACHE = __ULTRA_LCP_PRECACHE__/,
        'const PRECACHE = ' + JSON.stringify([...urls]),
      )
      writeFileSync(swPath, sw)
    },
  }
}

export default defineConfig({
  // 相对 base：让构建产物能部署到任意子路径（GitHub Pages 项目页 /ultra-lcp/），
  // 本地 root 部署同样成立；避免把仓库名/域名写死进产物。
  base: './',
  plugins: [inlineCritical(), asyncNonCriticalCss(), injectSWManifest(), react()],
  build: {
    target: 'es2018',
    sourcemap: false,
    cssCodeSplit: true,
    assetsInlineLimit: 4096,
    reportCompressedSize: true,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/react')) return 'react-vendor'
          if (id.includes('node_modules/echarts')) return 'echarts'
          if (id.includes('node_modules/three')) return 'three'
          return undefined
        },
      },
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
})
