import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

/**
 * Three.js 场景 —— 仅当用户切到「3D 场景」面板时才下载 three 分包（~150KB gz）。
 * 用 core 库 + 少量几何体，避免引入额外加载器。
 */
export default function Scene3D() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = ref.current
    if (!container) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#0b0e14')

    const camera = new THREE.PerspectiveCamera(60, container.clientWidth / container.clientHeight, 0.1, 1000)
    camera.position.set(0, 1.4, 6)

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(container.clientWidth, container.clientHeight)
    container.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.autoRotate = true
    controls.autoRotateSpeed = 1.6

    // 主几何体：二十面体线框
    const ico = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.6, 1),
      new THREE.MeshBasicMaterial({
        color: 0x7c5cff,
        wireframe: true,
        transparent: true,
        opacity: 0.85,
      }),
    )
    scene.add(ico)

    // 第二层：反向旋转的小球体点阵
    const inner = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.0, 1),
      new THREE.MeshBasicMaterial({ color: 0x00c9a7, wireframe: true, transparent: true, opacity: 0.4 }),
    )
    scene.add(inner)

    // 星空粒子
    const N = 1200
    const positions = new Float32Array(N * 3)
    for (let i = 0; i < N; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 40
      positions[i * 3 + 1] = (Math.random() - 0.5) * 40
      positions[i * 3 + 2] = (Math.random() - 0.5) * 40
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const stars = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ color: 0x98a2b8, size: 0.06, transparent: true, opacity: 0.8 }),
    )
    scene.add(stars)

    let raf = 0
    const clock = new THREE.Clock()
    const animate = () => {
      const t = clock.getElapsedTime()
      ico.rotation.y = t * 0.18
      ico.rotation.x = t * 0.09
      inner.rotation.y = -t * 0.35
      inner.rotation.z = t * 0.2
      stars.rotation.y = t * 0.02
      controls.update()
      renderer.render(scene, camera)
      raf = requestAnimationFrame(animate)
    }
    animate()

    const onResize = () => {
      const w = container.clientWidth
      const h = container.clientHeight
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    const ro = new ResizeObserver(onResize)
    ro.observe(container)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      geo.dispose()
      ico.geometry.dispose()
      ico.material.dispose()
      inner.geometry.dispose()
      inner.material.dispose()
      stars.material.dispose()
      renderer.dispose()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
  }, [])

  return (
    <section className="panel">
      <div className="panel__head">
        <h2>3D 场景</h2>
        <span>Three.js · 按需分包 · WebGL</span>
      </div>
      <div ref={ref} className="scene" aria-label="Three.js 交互式 3D 场景" />
    </section>
  )
}
