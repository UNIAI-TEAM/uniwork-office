/**
 * The copy of a page whose web is blocked (UNI-3062): what is written before its first byte of
 * content, and which hints are taken out of it. What a browser then really sends is the browser
 * test's job (web/e2e/html-preview-web-block.spec.ts).
 */
import { describe, expect, it } from 'vitest'
import { guardCsp, guardDocument, readGuard, safeSite } from '../src/shared/web-block'

const ALLOWED = { sites: ['https://cdn.example.com'] }

function directives(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy.split(';').map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/)
      return [name, sources]
    }),
  )
}

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')

describe('safeSite', () => {
  it('takes the https origin of an address', () => {
    expect(safeSite('https://CDN.Example.com/a/b.png?c=1')).toBe('https://cdn.example.com')
    expect(safeSite('https://cdn.example.com:8443/x')).toBe('https://cdn.example.com:8443')
    expect(safeSite('https://user:pw@cdn.example.com/x')).toBe('https://cdn.example.com')
  })

  it('refuses what a policy would read as more than one site', () => {
    for (const value of [
      'https://*',
      'https://*.example.com',
      'https://a.example.com;script-src',
      "https://a'unsafe-inline'.example.com",
      'https://a.example.com,b',
      'http://cdn.example.com',
      'data:text/html,x',
      'https://[::1]/x',
      'cdn.example.com',
      '',
    ])
      expect(safeSite(value), value).toBeNull()
  })

  it('reads a guard from outside the renderer, keeping only real sites', () => {
    expect(readGuard({ sites: ['https://a.example.com', 'https://*', 5] })).toEqual({
      sites: ['https://a.example.com'],
    })
    expect(readGuard({ sites: [] })).toEqual({ sites: [] })
    for (const value of [null, undefined, 'x', {}, { sites: 'https://a.example.com' }])
      expect(readGuard(value)).toBeNull()
  })
})

describe('guardCsp', () => {
  it('names no source on the web when nothing is allowed', () => {
    const csp = directives(guardCsp([]))
    expect(csp['default-src']).toEqual(["'none'"])
    for (const name of ['script-src', 'style-src', 'img-src', 'font-src', 'media-src', 'base-uri'])
      expect(
        csp[name]!.filter((s) => /^(https?|wss?):|^\*$/.test(s)),
        name,
      ).toEqual([])
    for (const name of ['connect-src', 'frame-src', 'worker-src', 'object-src', 'form-action'])
      expect(csp[name], name).toEqual(["'none'"])
    expect(csp.webrtc).toEqual(["'block'"])
  })

  it('keeps page scripts on', () => {
    const csp = directives(guardCsp([]))
    expect(csp['script-src']).toEqual(expect.arrayContaining(["'unsafe-inline'", "'unsafe-eval'"]))
  })

  it('opens exactly the allowed sites, and nothing that connects', () => {
    const csp = directives(guardCsp(ALLOWED.sites))
    for (const name of ['script-src', 'style-src', 'img-src', 'font-src', 'media-src', 'base-uri'])
      expect(csp[name], name).toContain('https://cdn.example.com')
    expect(csp['connect-src']).toEqual(["'none'"])
    expect(csp['frame-src']).toEqual(["'none'"])
  })
})

describe('guardDocument', () => {
  it('puts the policy before any content, after the doctype', () => {
    const out = guardDocument(
      '<!DOCTYPE html>\n<html lang="vi"><head><title>t</title></head><body>x</body></html>',
      ALLOWED,
    )
    expect(out.startsWith('<!DOCTYPE html><meta http-equiv="x-dns-prefetch-control"')).toBe(true)
    const doc = parse(out)
    expect(doc.compatMode).toBe('CSS1Compat')
    expect(doc.documentElement.lang).toBe('vi')
    expect(doc.head.children[0]!.getAttribute('content')).toBe('off')
    expect(doc.head.children[1]!.getAttribute('http-equiv')).toBe('Content-Security-Policy')
    expect(doc.head.children[1]!.getAttribute('content')).toBe(guardCsp(ALLOWED.sites))
    expect(doc.head.children[2]!.tagName).toBe('SCRIPT')
    expect(doc.title).toBe('t')
  })

  it('goes first when there is no doctype, and does not trust an odd comment', () => {
    for (const source of [
      '<p>x</p>',
      '<link rel=stylesheet href=a.css><!doctype html>',
      '<!--><img src=x>--><!doctype html>',
    ]) {
      const out = guardDocument(source, ALLOWED)
      expect(out.startsWith('<meta http-equiv="x-dns-prefetch-control"'), source).toBe(true)
    }
    expect(guardDocument('<!-- note -->\n<!doctype html><p>x</p>', ALLOWED)).toMatch(
      /^<!-- note -->\n<!doctype html><meta /,
    )
    expect(guardDocument('\ufeff<p>x</p>', ALLOWED).startsWith('\ufeff<meta ')).toBe(true)
  })

  it('takes out hints for sites that are not allowed', () => {
    const out = guardDocument(
      `<link rel="preconnect" href="https://a.example.net">
<link href=//b.example.net REL=dns-prefetch>
<LINK/rel='prefetch'/href='https://c.example.net/x'>
<link data-x=y"z rel=preload as=image href=https://d.example.net/i.png>
<link rel="pre&#99;onnect" href="https://e.example.net">
<link rel="modulepreload" href="https://f.example.net/m.js">
<link rel="prerender" href="next.html">
<link rel="stylesheet preload" href="https://g.example.net/s.css">
<link rel="preconnect" href="https://cdn.example.com&period;evil.test">`,
      ALLOWED,
    )
    const rels = [...parse(out).querySelectorAll('link')].map((l) => l.getAttribute('rel'))
    const live = rels
      .join(' ')
      .split(/\s+/)
      .filter((t) => /^(preconnect|dns-prefetch|prefetch|preload|modulepreload|prerender)$/.test(t))
    expect(live).toEqual([])
    expect(rels).toContain('stylesheet gx-preload')
  })

  it('keeps a hint for an allowed site, and every link that is not a hint', () => {
    const source = `<link rel="preconnect" href="https://cdn.example.com"><link rel="stylesheet" href="a.css"><link rel=icon href=i.png>`
    expect(guardDocument(source, ALLOWED).endsWith(source)).toBe(true)
  })

  it('takes out frames written in the source and declarative shadow roots', () => {
    const doc = parse(
      guardDocument(
        '<iframe srcdoc="<p>x</p>"></iframe><div><template shadowrootmode="open"><b></b></template></div><script type="speculationrules">{}</script>',
        ALLOWED,
      ),
    )
    expect(doc.querySelector('iframe')!.hasAttribute('srcdoc')).toBe(false)
    expect(doc.querySelector('template')!.hasAttribute('shadowrootmode')).toBe(false)
    expect(doc.querySelector('script[type="speculationrules"]')).toBeNull()
  })

  it('only adds characters, so a script that writes such a tag still parses', () => {
    const source = `<script>const a = "<link rel=preconnect href=x>", b = '<link rel="preload">'</script>`
    const out = guardDocument(source, ALLOWED)
    const body = [...parse(out).querySelectorAll('script')].at(-1)!.textContent!
    expect(() => new Function(body)).not.toThrow()
  })

  it('takes the WebRTC constructors away and removes the frames a script adds', async () => {
    const script = /<script data-gx-guard>([\s\S]*?)<\/script>/.exec(
      guardDocument('', ALLOWED),
    )![1]!
    const names = ['RTCPeerConnection', 'webkitRTCPeerConnection']
    const win = window as unknown as Record<string, unknown>
    for (const name of names) Object.defineProperty(win, name, { configurable: true, value: 1 })
    // run as the page's first script (no currentScript here: nothing to take out of the page)
    new Function(script)()
    for (const name of names) {
      expect(win[name], name).toBeUndefined()
      expect(Object.getOwnPropertyDescriptor(win, name)!.configurable, name).toBe(false)
    }
    document.body.innerHTML = '<div id="host"></div>'
    const host = document.getElementById('host')!
    host.append(document.createElement('iframe'))
    const shadow = host.attachShadow({ mode: 'closed' })
    await Promise.resolve()
    shadow.append(document.createElement('iframe'))
    await Promise.resolve()
    expect(document.querySelectorAll('iframe')).toHaveLength(0)
    expect(shadow.querySelectorAll('iframe')).toHaveLength(0)
  })
})
