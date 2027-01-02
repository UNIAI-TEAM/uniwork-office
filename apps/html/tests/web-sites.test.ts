/** The sites the "Cho tải" button names (UNI-3062): only what the page's source says it loads. */
import { describe, expect, it } from 'vitest'
import { collectSites } from '../src/renderer/preview/web-sites'

describe('collectSites', () => {
  it('reads pictures, media, styles, fonts and scripts', () => {
    const sites = collectSites(`<!doctype html><html><head>
<link rel="stylesheet" href="https://style.example.com/a.css">
<style>
@import "https://import.example.com/b.css";
@import url(https://import-url.example.com/c.css);
@font-face { font-family: f; src: url('https://font.example.com/f.woff2') }
body { background: image-set("https://set.example.com/1.png" 1x) }
/* url(https://comment.example.com/x.png) */
</style>
<script src="https://script.example.com/s.js"></script>
</head><body style="background-image:url(&quot;https://attr.example.com/bg.png&quot;)">
<img src="https://img.example.com/i.png" srcset="https://one.example.com/w_100,h_100/a.png 1x, https://two.example.com/b.png 2x">
<video poster="https://poster.example.com/p.jpg"><source src="https://video.example.com/v.mp4"><track src="https://track.example.com/t.vtt"></video>
<svg><image href="https://svg.example.com/x.png"/><use xlink:href="https://use.example.com/s.svg#a"/></svg>
<picture><source srcset="//relative-scheme.example.com/a.webp"></picture>
<template><img src="https://template.example.com/t.png"></template>
</body></html>`)
    expect(sites).toEqual(
      [
        'attr',
        'font',
        'img',
        'import-url',
        'import',
        'one',
        'poster',
        'relative-scheme',
        'script',
        'set',
        'style',
        'svg',
        'template',
        'track',
        'two',
        'use',
        'video',
      ].map((name) => `https://${name}.example.com`),
    )
  })

  it('resolves relative addresses against a base on the web', () => {
    expect(collectSites('<base href="https://base.example.com/dir/"><img src="a.png">')).toEqual([
      'https://base.example.com',
    ])
    expect(collectSites('<base href="https://base.example.com/"><p>no file</p>')).toEqual([])
    expect(collectSites('<base href="assets/"><img src="a.png">')).toEqual([])
  })

  it('reads addresses a script or a handler writes as a literal', () => {
    expect(
      collectSites(`<script>const a = 'https://lit.example.com/x', b = \`https://tpl.example.com/\${id}\`
const host = \`https://\${name}/y\`
const q = "/go?u=https://query.example.com"</script>
<button onclick="new Image().src='https://handler.example.com/p'">x</button>`),
    ).toEqual(['handler', 'lit', 'tpl'].map((name) => `https://${name}.example.com`))
  })

  it('names nothing for links, frames, local files, data or plain http', () => {
    expect(
      collectSites(`<a href="https://link.example.com">x</a>
<iframe src="https://frame.example.com"></iframe>
<form action="https://form.example.com"></form>
<link rel="canonical" href="https://canonical.example.com">
<link rel="icon" href="https://icon.example.com/i.ico">
<img src="pic.png"><img src="data:image/png;base64,AAAA">
<img src="http://plain.example.com/a.png">
<p>https://text.example.com/a.png</p>`),
    ).toEqual([])
  })
})
