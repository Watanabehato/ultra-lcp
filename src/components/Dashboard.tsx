import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import {
  BarChart,
  LineChart,
  PieChart,
  type BarSeriesOption,
  type LineSeriesOption,
  type PieSeriesOption,
} from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  type GridComponentOption,
  type TooltipComponentOption,
  type LegendComponentOption,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { ComposeOption } from 'echarts/core'

// 按需注册：只打包用到的图表与组件（echarts 分包从全量 ~1MB 降至 ~508KB min / ~147KB br）
echarts.use([
  BarChart,
  LineChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer,
])

type ECOption = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | PieSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
>

const PALETTE = ['#7c5cff', '#00c9a7', '#4aa8ff', '#ffb454', '#ff5c7a']

// 模拟数据：单页资源加载时序（ms）
const resourceTimeline = {
  x: ['HTML', 'critical CSS', 'entry JS', 'react-vendor', 'app CSS', 'hero AVIF', 'SDK', 'gallery #1', 'echarts', 'three'],
  y: [420, 0, 980, 1080, 1100, 1320, 2200, 2600, 3400, 4100],
}

export default function Dashboard() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!ref.current) return
    const el = ref.current
    const chart = echarts.init(el)

    const line: ECOption = {
      color: PALETTE,
      tooltip: { trigger: 'axis' },
      grid: { left: 40, right: 20, top: 30, bottom: 30 },
      xAxis: {
        type: 'category',
        data: resourceTimeline.x,
        axisLabel: { rotate: 30, fontSize: 10, color: '#98a2b8' },
      },
      yAxis: {
        type: 'value',
        name: 'ms',
        nameTextStyle: { color: '#98a2b8' },
        axisLabel: { color: '#98a2b8' },
        splitLine: { lineStyle: { color: 'rgba(255,255,255,0.06)' } },
      },
      series: [
        {
          type: 'line',
          smooth: true,
          symbol: 'circle',
          symbolSize: 6,
          data: resourceTimeline.y,
          lineStyle: { width: 3 },
          areaStyle: { opacity: 0.18 },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { type: 'dashed', color: '#ff5c7a', width: 1 },
            label: { formatter: 'LCP 目标 1500ms', color: '#ff5c7a', fontSize: 11, position: 'insideEndTop' },
            data: [{ yAxis: 1500 }],
          },
        },
      ],
    }

    const bar: ECOption = {
      color: PALETTE,
      tooltip: { trigger: 'axis' },
      grid: { left: 60, right: 20, top: 30, bottom: 30 },
      xAxis: {
        type: 'value',
        axisLabel: { color: '#98a2b8' },
        splitLine: { lineStyle: { color: 'rgba(255,255,255,0.06)' } },
      },
      yAxis: {
        type: 'category',
        data: ['HTML', 'CSS', 'entry JS', 'react-vendor', 'ECharts 分包', 'Three 分包'],
        axisLabel: { color: '#98a2b8' },
      },
      series: [
        {
          type: 'bar',
          data: [4.2, 9.1, 6.8, 12.4, 82, 64],
          barWidth: '55%',
          label: { show: true, position: 'right', color: '#98a2b8', formatter: '{c} KB' },
          itemStyle: { borderRadius: [0, 6, 6, 0] },
        },
      ],
    }

    const pie: ECOption = {
      color: PALETTE,
      tooltip: { trigger: 'item' },
      legend: { bottom: 0, textStyle: { color: '#98a2b8', fontSize: 11 } },
      series: [
        {
          type: 'pie',
          radius: ['42%', '70%'],
          center: ['50%', '44%'],
          itemStyle: { borderRadius: 6, borderColor: '#141a26', borderWidth: 2 },
          label: { color: '#98a2b8', fontSize: 11, formatter: '{b}\n{d}%' },
          data: [
            { name: '关键路径', value: 15, itemStyle: { color: '#00c9a7' } },
            { name: '懒加载分包', value: 146, itemStyle: { color: '#7c5cff' } },
            { name: '图片资源', value: 210, itemStyle: { color: '#4aa8ff' } },
            { name: 'SDK/其余', value: 30, itemStyle: { color: '#ffb454' } },
          ],
        },
      ],
    }

    chart.setOption(line)
    // 简单轮播展示三张图（示意）
    const charts: ECOption[] = [line, bar, pie]
    let i = 0
    const timer = window.setInterval(() => {
      i = (i + 1) % charts.length
      chart.setOption(charts[i], { notMerge: true })
    }, 4000)

    const ro = new ResizeObserver(() => chart.resize())
    ro.observe(el)

    return () => {
      window.clearInterval(timer)
      ro.disconnect()
      chart.dispose()
    }
  }, [])

  return (
    <section className="panel">
      <div className="panel__head">
        <h2>加载性能看板</h2>
        <span>ECharts · 按需分包 · 3 类图表 + 4 组件 + Canvas 渲染器</span>
      </div>
      <div ref={ref} className="chart" role="img" aria-label="加载性能时序图" />
    </section>
  )
}
