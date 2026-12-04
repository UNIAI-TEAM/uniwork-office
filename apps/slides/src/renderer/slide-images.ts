import { useEffect, useRef, useState } from 'react'
import type { RenderFill, RenderNode, RenderSlide, RenderTextLayout } from '@genoffice/pptx-render'
import { createImageLoader } from './image-loader'

/** Resources actually painted by NodeBody / ChartBody, including decorations and group children. */
export function imageUrls(nodes: readonly RenderNode[], background?: RenderFill): Set<string> {
  const urls = new Set<string>()
  const fill = (f?: RenderFill) => {
    if (f?.kind === 'image' && f.dataUrl) urls.add(f.dataUrl)
  }
  const text = (t?: RenderTextLayout) => {
    for (const line of t?.lines ?? [])
      for (const run of line.runs) if (run.image) urls.add(run.image)
  }
  const walk = (items: readonly RenderNode[]) => {
    for (const n of items) {
      switch (n.type) {
        case 'picture':
          if (n.dataUrl) urls.add(n.dataUrl)
          fill(n.fill)
          break
        case 'shape':
        case 'text':
          fill(n.fill)
          fill(n.fillOverlay)
          text(n.text)
          break
        case 'chart':
          fill(n.bgFill)
          fill(n.plotRect?.fill)
          for (const bar of n.bars) fill(bar.fill)
          break
        case 'table':
          fill(n.bgFill)
          for (const cell of n.cells) {
            fill(cell.fill)
            text(cell.text)
          }
          break
        case 'group':
          walk(n.children)
          break
      }
    }
  }
  fill(background)
  walk(nodes)
  return urls
}

// Session edit replies replace changed render trees; undo and reorder can reuse the others.
const bySlide = new WeakMap<RenderSlide, ReadonlySet<string>>()
export function deckImageUrls(slides: readonly RenderSlide[]): Set<string> {
  const all = new Set<string>()
  for (const slide of slides) {
    let urls = bySlide.get(slide)
    if (!urls) {
      urls = imageUrls(slide.nodes, slide.background)
      bySlide.set(slide, urls)
    }
    for (const url of urls) all.add(url)
  }
  return all
}

export function useSlideImages(slides: readonly RenderSlide[] | null) {
  const [images, setImages] = useState(() => new Map<string, HTMLImageElement>())
  const loaderRef = useRef<ReturnType<typeof createImageLoader> | null>(null)
  useEffect(() => {
    const loader = createImageLoader((entries) =>
      setImages((prev) => {
        const next = new Map(prev)
        for (const [url, image] of entries) next.set(url, image)
        return next
      }),
    )
    loaderRef.current = loader
    return () => {
      loader.dispose()
      loaderRef.current = null
    }
  }, [])
  useEffect(() => {
    const loader = loaderRef.current!
    const urls = deckImageUrls(slides ?? [])
    const removed = loader.retain(urls)
    if (removed.length)
      setImages((prev) => {
        const next = new Map(prev)
        for (const url of removed) next.delete(url)
        return next
      })
    loader.load(urls)
  }, [slides])
  return { images, loaderRef }
}
