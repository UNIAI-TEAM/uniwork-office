import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import katex from 'katex'
import { describe, expect, it, vi } from 'vitest'
import { Markdown } from '../src/Markdown'

const html = (text: string): string => renderToStaticMarkup(createElement(Markdown, { text }))
const mathCount = (s: string): number => s.split('class="ai-md-math').length - 1

describe('Markdown math', () => {
  it('typesets $…$ and \\(…\\) inline', () => {
    for (const src of ['Let $x^2$ hold', 'Let \\(x^2\\) hold']) {
      const out = html(src)
      expect(out).toContain('class="ai-md-math"')
      expect(out).toContain('class="katex"')
      expect(out).not.toContain('class="katex-display"')
    }
  })

  it('typesets $$…$$ and \\[…\\] as display math, on one line or several', () => {
    for (const src of ['$$x^2$$', '\\[x^2\\]', '$$\nx^2\n$$', '\\[\n x^2\n\\]', 'a $$x$$ b']) {
      const out = html(src)
      expect(out).toContain('ai-md-math-display')
      expect(out).toContain('class="katex-display"')
    }
  })

  it('does not treat * or _ inside math as emphasis', () => {
    const out = html('$a*b*c$ and $x_1 + y_2$')
    expect(out).not.toContain('<em>')
    expect(mathCount(out)).toBe(2)
  })

  it('still applies emphasis around math', () => {
    const out = html('**sum $x$**')
    expect(out).toContain('<strong>')
    expect(out).toContain('class="katex"')
  })

  it('keeps an escaped dollar sign literal', () => {
    const out = html('pay \\$5 and \\$10')
    expect(out).toContain('pay $5 and $10')
    expect(out).not.toContain('katex')
  })

  it('does not turn prices into math', () => {
    for (const src of ['costs $5 and $10', 'costs $5 and $ 10', 'a $ b $ c']) {
      const out = html(src)
      expect(out).not.toContain('katex')
      expect(out).toContain(src)
    }
  })

  it('keeps shell variables and glued dollars as text', () => {
    for (const src of ['Run $HOME/bin:$PATH now', 'echo $HOME/x $PATH/y', '$a$b']) {
      const out = html(src)
      expect(out).not.toContain('katex')
      expect(out).toContain(src)
    }
  })

  it('still typesets common math next to punctuation', () => {
    for (const src of ['$x^2$', '$a+b$.', '($\\alpha$)', '$E=mc^2$,', 'the value $n$-th']) {
      const out = html(src)
      expect(out).toContain('class="katex"')
      expect(out).not.toContain('$')
    }
  })

  it('counts backslashes before a dollar sign', () => {
    expect(html('a\\\\$b$')).toContain('class="katex"')
    expect(html('a\\\\$b$')).not.toContain('a$')
    expect(html('pay \\$5')).toContain('pay $5')
  })

  it('typesets math in list items and headings', () => {
    const out = html('# Title $x^2$\n\n- item $y$\n- \\(z\\)')
    expect(mathCount(out)).toBe(3)
    expect(out).toContain('class="ai-md-h"')
    expect(out).toContain('<li')
  })

  it('scans long runs of unclosed openers quickly', () => {
    const t = Date.now()
    html('\\('.repeat(50000))
    html('$$'.repeat(25000))
    html('\\['.repeat(50000))
    html('['.repeat(50000))
    html('\\[' + '\\'.repeat(50000))
    html('\\[a\\\\'.repeat(20000))
    html('\\[a\n'.repeat(20000))
    html('$$a\n'.repeat(20000))
    expect(Date.now() - t).toBeLessThan(5000)
  })

  it('leaves $ in inline code and fenced code literal', () => {
    const inline = html('use `$x$` here')
    expect(inline).toContain('<code dir="ltr">$x$</code>')
    expect(inline).not.toContain('katex')
    const fenced = html('```\n$$\nx\n$$\n$y$\n```')
    expect(fenced).toContain('$$\nx\n$$\n$y$')
    expect(fenced).not.toContain('katex')
  })

  it('typesets math in table cells', () => {
    const out = html('| f | value |\n| - | - |\n| $x^2$ | \\(y\\) |')
    expect(out).toContain('<table')
    expect(mathCount(out)).toBe(2)
  })

  it('keeps unclosed or streaming formulas as raw text', () => {
    for (const src of [
      '$$ x^2',
      '$$\nx^2',
      '\\[ x^2',
      '\\[\nx^2\n\nnext paragraph',
      'a $x^2',
      'a \\(x',
    ]) {
      const out = html(src)
      expect(out).not.toContain('katex')
      expect(out).not.toContain('class="ai-md-math')
    }
    expect(html('\\[ x^2')).toContain('\\[ x^2')
    expect(html('$$\nx^2')).toContain('$$<br/>x^2')
  })

  it('falls back to the source when KaTeX rejects the formula', () => {
    const out = html('see $\\frac{1$ and $$\\badcmd{x}$$')
    expect(out).not.toContain('katex')
    expect(out).toContain('$\\frac{1$')
    expect(out).toContain('$$\\badcmd{x}$$')
  })

  it('never injects markup from the text', () => {
    const out = html('$<img src=x onerror=alert(1)>$')
    expect(out).not.toContain('<img')
  })

  it('keeps amounts and cell references as text', () => {
    for (const src of [
      'costs $5-$10',
      'US$5 and US$10',
      'from $1,000 to $2,000',
      '($5) or ($10)',
      'use =SUM($A$1:$A$10)+$B$2',
    ]) {
      const out = html(src)
      expect(out).not.toContain('katex')
      expect(out).toContain(src)
    }
  })

  it('reads a sentence between two dollar signs as prose, formatting and all', () => {
    const src = 'giá $10, gói B 20$.'
    expect(html(src)).toBe(`<div class="ai-md"><p dir="auto">${src}</p></div>`)
    expect(html('giá $10 và *thuế* 20$')).toContain('<em>thuế</em>')
    // accents inside \text{} are still a formula
    expect(html('$\\text{giá} = 5$')).toContain('class="katex"')
  })

  it('keeps nav links and citation tokens working around math', () => {
    const nav = { scheme: 'sheetnav://', onNavigate: () => {} }
    const inlineToken = { pattern: /\[S1\]/, render: () => createElement('sup', null, 'cite') }
    const out = renderToStaticMarkup(
      createElement(Markdown, {
        text: '$x^2$ at [B2](sheetnav://Data!$B$2) [S1]\n\nprice $10 in [C3](sheetnav://S!C3) is 20$',
        nav,
        inlineToken,
      }),
    )
    expect(mathCount(out)).toBe(1)
    expect(out).toContain('href="sheetnav://Data!$B$2"')
    expect(out).toContain('href="sheetnav://S!C3"')
    expect(out).toContain('<sup>cite</sup>')
  })

  it('reads amounts around a citation or a linking word as prose', () => {
    const inlineToken = { pattern: /\[S1\]/, render: () => createElement('sup', null, 'cite') }
    const out = renderToStaticMarkup(
      createElement(Markdown, { text: 'Estimated $10 [S1], then 20$', inlineToken }),
    )
    expect(out).toContain('$10 <sup>cite</sup>, then 20$')
    expect(html('between $10 and 20$')).not.toContain('katex')
    expect(html('$a \\to b$ and $x \\text{ and } y$')).not.toContain('$')
  })

  it('shows no half of a display formula while it streams in', () => {
    for (const src of ['$$x$', 'so $$x + y$'])
      expect(html(src)).toBe(`<div class="ai-md"><p dir="auto">${src}</p></div>`)
    expect(html('so $$x + y$$')).toContain('ai-md-math-display')
  })

  it('typesets a formula once while the reply streams in', () => {
    const render = vi.spyOn(katex, 'renderToString')
    const src = 'Streamed $q_{17}$ text'
    for (let end = 1; end <= src.length; end++) html(src.slice(0, end))
    expect(render).toHaveBeenCalledTimes(1)
    render.mockRestore()
  })

  it('typesets nothing again when a chat of several long replies renders again', () => {
    const replies = [0, 1].map((r) =>
      Array.from({ length: 290 }, (_, i) => `$r_{${r}} + y_{${i}}$`).join(' '),
    )
    for (const reply of replies) html(reply)
    const render = vi.spyOn(katex, 'renderToString')
    for (const reply of replies) expect(mathCount(html(reply))).toBe(290)
    expect(render).not.toHaveBeenCalled()
    render.mockRestore()
  })

  it('takes a row break with a gap for no opener', () => {
    for (const src of [
      '\\[\\begin{matrix} a \\\\[2pt] b \\end{matrix}\\]',
      '\\(\\begin{matrix} a \\\\(b) \\end{matrix}\\)',
    ])
      expect(mathCount(html(src))).toBe(1)
  })

  it('stops typesetting past the budget of one reply', () => {
    const out = html(Array.from({ length: 1000 }, (_, i) => `$x_{${i}}$`).join(' '))
    expect(mathCount(out)).toBe(300)
    expect(out).toContain('$x_{999}$')
  })

  it('leaves links, images and HTML attributes inert', () => {
    for (const tex of [
      '\\href{javascript:alert(1)}{x}',
      '\\url{https://example.com}',
      '\\includegraphics{https://example.com/a.png}',
      '\\htmlData{a=b}{x}',
      '\\htmlClass{evil}{x}',
    ]) {
      const out = html(`$${tex}$`)
      expect(out).not.toMatch(/<a[\s>]|<img|\shref=|\ssrc=|data-a=|class="[^"]*evil/)
    }
  })

  it('bounds size, macro expansion and length', () => {
    // maxSize clamps the box
    expect(html('$\\rule{9999em}{9999em}$')).not.toContain('9999em;')
    // a definition could emit without end: the formula stays source, on one line or several
    const bomb = `\\def\\a{${'x'.repeat(900)}}${'\\a'.repeat(500)}`
    for (const src of [`$$${bomb}$$`, `$$\n${bomb}\n$$`, '$\\newcommand{\\a}{x}\\a$']) {
      const out = html(src)
      expect(out).not.toContain('katex')
    }
    // built-in macros stop at maxExpand, and a very long block is not typeset
    expect(html(`$$${'\\iff '.repeat(390)}$$`)).not.toContain('katex')
    expect(html(`$$\n${'x+'.repeat(2500)}\n$$`)).not.toContain('katex')
  })
})
