import { PERSISTABLE_IMAGE_URL } from './persistable-image'

// Preserve spreadsheet style rules and cell spans. Only formatting markup crosses
// from the inert template into the measuring document; only inline bitmaps load.
const elements = new Set(
  'style main article section header footer figure figcaption div span p br pre blockquote ul ol li h1 h2 h3 h4 h5 h6 table caption colgroup col thead tbody tfoot tr td th b strong i em u s del sub sup font img a code hr'.split(
    ' ',
  ),
)
const attributes = new Set(
  'style class id colspan rowspan span width height align valign bgcolor border cellpadding cellspacing color face size dir'.split(
    ' ',
  ),
)

function content(doc: Document, html: string, text: string): HTMLElement {
  const box = doc.createElement('div')
  box.style.cssText =
    'display:inline-block;box-sizing:border-box;max-width:624px;padding:2px;' +
    'background:white;color:black;font:11pt Calibri,Carlito,Aptos,Arial,sans-serif;overflow-wrap:anywhere'
  if (html.trim()) {
    const template = doc.createElement('template')
    template.innerHTML = html
    for (const el of template.content.querySelectorAll('*')) {
      if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !elements.has(el.localName)) {
        el.remove()
        continue
      }
      for (const { name, value } of [...el.attributes]) {
        if (el.localName === 'img' && name === 'src' && PERSISTABLE_IMAGE_URL.test(value)) continue
        if (!attributes.has(name)) el.removeAttribute(name)
      }
      if (el.localName === 'img' && !el.hasAttribute('src')) el.remove()
    }
    box.append(template.content)
  }
  if (!box.hasChildNodes() && text) {
    box.style.whiteSpace = 'pre-wrap'
    box.textContent = text
  }
  return box
}

export async function clipboardPicture(html: string, text: string) {
  const frame = document.createElement('iframe')
  frame.sandbox.add('allow-same-origin')
  frame.tabIndex = -1
  frame.inert = true
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText =
    'position:fixed;left:-10000px;top:0;width:624px;height:1px;border:0;visibility:hidden'
  // Set the policy before inserting any clipboard content, including CSS imports.
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><body style="margin:0">`
  try {
    const ready = new Promise<void>((resolve) => {
      frame.onload = () => resolve()
    })
    document.body.append(frame)
    await ready
    const doc = frame.contentDocument
    if (!doc) return null
    const box = content(doc, html, text)
    doc.body.append(box)
    await Promise.allSettled([...box.querySelectorAll('img')].map((img) => img.decode()))
    const bounds = box.getBoundingClientRect()
    const width = Math.ceil(Math.max(bounds.width, box.scrollWidth))
    const height = Math.ceil(Math.max(bounds.height, box.scrollHeight))
    if (!width || !height) return null
    // Match Word's layout size, with more samples per inch for print and zoom.
    const scale = Math.min(
      2,
      16384 / width,
      16384 / height,
      Math.sqrt(16_000_000 / (width * height)),
    )
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const markup = new XMLSerializer().serializeToString(box)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}">${markup}</foreignObject></svg>`
    const image = new Image()
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    await image.decode()
    ctx.drawImage(image, 0, 0)
    return { dataUrl: canvas.toDataURL('image/png'), size: { width, height } }
  } catch {
    return null
  } finally {
    frame.remove()
  }
}
