import type { CSSProperties } from 'react'
import images from '../gallery-images.json'

/** 由 scripts/generate-images.mjs 生成的高清图清单（AVIF + WebP 多档宽度） */
type GalleryImage = {
  id: string
  title: string
  alt: string
  width: number
  height: number
  size: string
  avif: Record<string, string>
  webp: Record<string, string>
}

const gallery: GalleryImage[] = images

function toSrcset(widths: Record<string, string>) {
  return Object.entries(widths)
    .map(([w, url]) => `${url} ${w}w`)
    .join(', ')
}

const SIZES = '(min-width: 1100px) 30vw, (min-width: 720px) 45vw, 92vw'

export default function Gallery() {
  return (
    <div className="gallery">
      {gallery.map((img) => {
        // 渐进式加载：图片就位前套一层模糊滤镜，onLoad 后移除
        const reveal: CSSProperties = {}
        return (
          <figure className="gallery__item" key={img.id}>
            <picture>
              <source type="image/avif" srcSet={toSrcset(img.avif)} sizes={SIZES} />
              <source type="image/webp" srcSet={toSrcset(img.webp)} sizes={SIZES} />
              <img
                className="lazied"
                loading="lazy"
                decoding="async"
                fetchpriority="low"
                width={img.width}
                height={img.height}
                src={img.webp['960']}
                srcSet={toSrcset(img.webp)}
                sizes={SIZES}
                alt={img.alt}
                onLoad={(e) => e.currentTarget.classList.remove('lazied')}
                style={reveal}
              />
            </picture>
            <figcaption>
              <span>{img.title}</span>
              <span>{img.size}</span>
            </figcaption>
          </figure>
        )
      })}
    </div>
  )
}
