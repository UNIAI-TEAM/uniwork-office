import { parse, type DefaultTreeAdapterTypes as T } from 'parse5'
import { describe, expect, it } from 'vitest'
import { buildParseMap, type ParseMap } from '../src/renderer/document/parse-map'
import { compileOps } from '../src/renderer/document/ops'
import { applyPatches } from '../src/renderer/document/patch'
import {
  isWithheld,
  redactClearPlan,
  redactMarkPlan,
  type RedactPlan,
} from '../src/renderer/document/redact-edit'
import { buildProjection, collectWithheld, sanitizeLabel } from '../src/renderer/ai/redact'

/**
 * The reader-facing half of withholding a span: which of the three marks a source
 * selection turns into, and what is the smallest edit that writes it.
 *
 * The property under test is never "a plan was produced" but "after the plan runs,
 * `ai/redact.ts` — the projection the model actually reads — withholds exactly the
 * selected characters, and the rest of the file is untouched". A mark that looks
 * right and withholds nothing is the failure this file exists to catch.
 */

const LABEL = 'client phone'
const SECRET = '13800138000'

const mapOf = (html: string): ParseMap => buildParseMap(html, 1, null)

/** run a plan the way the app does: ops compile, patches are spliced, then committed */
function run(html: string, plan: RedactPlan | null): string {
  if (!plan) throw new Error('expected a plan')
  if (plan.ops.length > 0) {
    const compiled = compileOps(html, mapOf(html), plan.ops)
    expect(compiled.errors).toEqual([])
    return applyPatches(html, compiled.patches)
  }
  return applyPatches(html, plan.patches)
}

/** select the first occurrence of `text` in `html` */
function spanOf(html: string, text: string): [number, number] {
  const from = html.indexOf(text)
  if (from < 0) throw new Error(`fixture does not contain ${text}`)
  return [from, from + text.length]
}

describe('withholding visible text', () => {
  const html = `<p>Call ${SECRET} now</p>`

  it('wraps the selection in a span carrying the mark, byte for byte', () => {
    const [from, to] = spanOf(html, SECRET)
    const out = run(html, redactMarkPlan(html, mapOf(html), from, to, LABEL))
    expect(out).toBe(`<p>Call <span data-gx-redact="${LABEL}">${SECRET}</span> now</p>`)
  })

  it('leaves the projection holding the marker instead of the words', () => {
    const [from, to] = spanOf(html, SECRET)
    const out = run(html, redactMarkPlan(html, mapOf(html), from, to, LABEL))
    const view = buildProjection(out, mapOf(out)).view
    expect(view).toContain(`<span data-gx-redact="${LABEL}">{{${LABEL}}}</span>`)
    expect(view).not.toContain(SECRET)
  })

  it('addresses the range through the source, not through the decoded text', () => {
    // `&amp;` is six characters in the file and one in the document: reading the
    // range on the wrong side of that gap wraps the wrong words
    const withEntity = `<p>Tom &amp; Jerry call ${SECRET}</p>`
    const [from, to] = spanOf(withEntity, SECRET)
    const out = run(withEntity, redactMarkPlan(withEntity, mapOf(withEntity), from, to, LABEL))
    expect(out).toBe(`<p>Tom &amp; Jerry call <span data-gx-redact="${LABEL}">${SECRET}</span></p>`)
  })
})

describe('withholding an attribute value', () => {
  const html = `<img src="https://cdn.example.com/logo.png" alt="Logo">`

  it('marks the attribute the reader dragged over, name and quotes included', () => {
    // in the source, selecting `src="…"` whole is the gesture, not just the value
    const [from, to] = spanOf(html, 'src="https://cdn.example.com/logo.png"')
    const out = run(html, redactMarkPlan(html, mapOf(html), from, to, 'logo url'))
    expect(out).toBe(
      `<img src="https://cdn.example.com/logo.png" alt="Logo" data-gx-redact-src="logo url">`,
    )
    const view = buildProjection(out, mapOf(out)).view
    expect(view).toContain('src="{{logo url}}"')
    // the other attribute is none of the reader's business
    expect(view).toContain('alt="Logo"')
  })

  it('marks the element content when the selection is a tag that has one', () => {
    const para = '<p title="note">hi</p>'
    const [from, to] = spanOf(para, '<p')
    const out = run(para, redactMarkPlan(para, mapOf(para), from, to, 'greeting'))
    expect(out).toBe('<p title="note" data-gx-redact="greeting">hi</p>')
    expect(collectWithheld(out, mapOf(out))).toEqual([
      expect.objectContaining({ kind: 'content', label: 'greeting' }),
    ])
  })

  it('writes nothing only when a void element carries nothing at all', () => {
    // `data-gx-redact` on an <img> is still inert — the projection drops an
    // empty range — so a void element's payload is its attributes, and a whole
    // tag selection marks every value on it. With no values there is genuinely
    // nothing to withhold and the command reports that rather than pretending.
    const bare = '<br>'
    expect(redactMarkPlan(bare, mapOf(bare), 0, bare.length, 'logo')).toBeNull()
  })
})

describe('withholding a value inside a <script>', () => {
  const html = `<script>const apiKey = "${SECRET}";</script>`

  it('puts the mark in front of the literal, not inside the quotes', () => {
    // the selection starts at the `=`, well before the opening quote: inserting
    // where the selection starts would land between the quotes, where the engine's
    // own scan finds the closing quote first and the span comes back inverted
    const [from, to] = spanOf(html, `= "${SECRET}"`)
    const out = run(html, redactMarkPlan(html, mapOf(html), from, to, 'api key'))
    expect(out).toBe(`<script>const apiKey = /*gx:redact:api key*/"${SECRET}";</script>`)
    expect(collectWithheld(out, mapOf(out))).toEqual([
      expect.objectContaining({ kind: 'literal', label: 'api key' }),
    ])
  })

  it('finds the same literal when only the value is selected', () => {
    const [from, to] = spanOf(html, SECRET)
    const out = run(html, redactMarkPlan(html, mapOf(html), from, to, 'api key'))
    expect(out).toBe(`<script>const apiKey = /*gx:redact:api key*/"${SECRET}";</script>`)
    expect(buildProjection(out, mapOf(out)).view).not.toContain(SECRET)
  })

  it('keeps a label that could close the comment from becoming code', () => {
    const [from, to] = spanOf(html, SECRET)
    const out = run(html, redactMarkPlan(html, mapOf(html), from, to, 'a*/b'))
    // sanitizeLabel is the one rule for both carriers, so the two characters are
    // dropped rather than blanked — a label is a name, and keeping one rule
    // means there is no second sanitizer to drift out of step
    expect(out).toBe(`<script>const apiKey = /*gx:redact:ab*/"${SECRET}";</script>`)
    // the script is still one comment followed by one string
    expect(collectWithheld(out, mapOf(out))).toEqual([
      expect.objectContaining({ kind: 'literal', label: 'ab' }),
    ])
  })

  it('strips the same characters from an attribute label, so both carriers agree', () => {
    // the same label reaching the same reader by the other route must read back
    // the same way, or the prompt and the file would disagree
    const attr = sanitizeLabel('a*/b')
    expect(attr).toBe('ab')
  })
})

describe('a void element', () => {
  it('withholds every value on a whole-tag selection rather than doing nothing', () => {
    // `<img src="…">` has no content, so a content mark on it is inert and the
    // projection would drop it. Silently writing nothing is the worst outcome:
    // the reader would think the command failed.
    const html = '<img src="https://cdn.example.com/logo.png" alt="company logo">'
    const from = html.indexOf('<img')
    const out = run(html, redactMarkPlan(html, mapOf(html), from, html.length, 'logo'))
    expect(out).toContain('data-gx-redact-src="logo"')
    expect(out).toContain('data-gx-redact-alt="logo"')
    const view = buildProjection(out, mapOf(out)).view
    expect(view).not.toContain('cdn.example.com')
    expect(view).not.toContain('company logo')
  })

  it('leaves a void element with no values alone', () => {
    const html = '<br>'
    expect(redactMarkPlan(html, mapOf(html), 0, html.length, 'x')).toBeNull()
  })
})

describe('a selection no mark describes', () => {
  it('marks a <style> element rather than wrapping a span inside its text', () => {
    const html = '<style>.a { color: red }</style>'
    const [from, to] = spanOf(html, 'color: red')
    const out = run(html, redactMarkPlan(html, mapOf(html), from, to, 'theme css'))
    expect(out).toBe('<style data-gx-redact="theme css">.a { color: red }</style>')
  })

  it('falls back to the element when the selection crosses markup', () => {
    const html = '<div><p>one</p><p>two</p></div>'
    const [from, to] = spanOf(html, 'one</p><p>two')
    const out = run(html, redactMarkPlan(html, mapOf(html), from, to, 'body copy'))
    expect(out).toBe('<div data-gx-redact="body copy"><p>one</p><p>two</p></div>')
  })

  it('returns nothing for a label that sanitizes away', () => {
    const html = `<p>Call ${SECRET} now</p>`
    const [from, to] = spanOf(html, SECRET)
    expect(redactMarkPlan(html, mapOf(html), from, to, '  <>  ')).toBeNull()
  })
})

describe('clearing a mark', () => {
  it('drops a whole wrapper the reader selected, text and all but the wrapper', () => {
    const html = `<p>Call <span data-gx-redact="${LABEL}">${SECRET}</span> now</p>`
    const [from, to] = spanOf(html, `<span data-gx-redact="${LABEL}">${SECRET}</span>`)
    const out = run(html, redactClearPlan(html, mapOf(html), from, to))
    expect(out).toBe(`<p>Call ${SECRET} now</p>`)
  })

  it('drops the wrapper too when the selection is the marked text itself', () => {
    // a span of the author's without attributes never carries a mark, so this one is ours
    const html = `<p>Call <span data-gx-redact="${LABEL}">${SECRET}</span> now</p>`
    const [from, to] = spanOf(html, SECRET)
    const out = run(html, redactClearPlan(html, mapOf(html), from, to))
    expect(out).toBe(`<p>Call ${SECRET} now</p>`)
  })

  it('keeps an author element and takes only the attribute off it', () => {
    const html = `<p data-gx-redact="body copy">Call ${SECRET}</p>`
    const [from, to] = spanOf(html, SECRET)
    const out = run(html, redactClearPlan(html, mapOf(html), from, to))
    expect(out).toBe(`<p>Call ${SECRET}</p>`)
  })

  it('leaves the attribute alone and drops only its mark', () => {
    const html = `<img src="https://cdn.example.com/logo.png" data-gx-redact-src="logo url">`
    const [from, to] = spanOf(html, 'https://cdn.example.com/logo.png')
    const out = run(html, redactClearPlan(html, mapOf(html), from, to))
    expect(out).toBe(`<img src="https://cdn.example.com/logo.png">`)
  })

  it('removes the comment and nothing else from a <script>', () => {
    const html = `<script>const apiKey = /*gx:redact:api key*/"${SECRET}";</script>`
    const [from, to] = spanOf(html, `"${SECRET}"`)
    const out = run(html, redactClearPlan(html, mapOf(html), from, to))
    expect(out).toBe(`<script>const apiKey = "${SECRET}";</script>`)
    expect(collectWithheld(out, mapOf(out))).toEqual([])
  })

  it('clears every mark the selection touches', () => {
    for (const [html, clean] of [
      [
        '<table><tr><td data-gx-redact="a">1</td><td data-gx-redact="b">2</td></tr></table>',
        '<table><tr><td>1</td><td>2</td></tr></table>',
      ],
      [
        '<img src="x.png" alt="Jane" data-gx-redact-src="a" data-gx-redact-alt="b">',
        '<img src="x.png" alt="Jane">',
      ],
      ['<script>f(/*gx:redact:a*/"x",/*gx:redact:b*/"y")</script>', '<script>f("x","y")</script>'],
    ] as const)
      expect(run(html, redactClearPlan(html, mapOf(html), 0, html.length))).toBe(clean)
  })

  it('finds nothing to clear on a plain selection', () => {
    const html = `<p>Call ${SECRET} now</p>`
    const [from, to] = spanOf(html, SECRET)
    expect(redactClearPlan(html, mapOf(html), from, to)).toBeNull()
  })
})

/** The page as it is read again, without our marks: a wrapper of ours is not there, its words are. */
function shape(html: string): unknown {
  const nodes = (list: readonly T.ChildNode[]): unknown[] => {
    const out: unknown[] = []
    for (const node of list) {
      let read: unknown[] = ['value' in node ? node.value : node]
      if ('tagName' in node) {
        const attrs = node.attrs.filter((a) => !a.name.startsWith('data-gx-redact'))
        const wrapper = node.tagName === 'span' && attrs.length < node.attrs.length && !attrs.length
        read = nodes('content' in node ? node.content.childNodes : node.childNodes)
        if (!wrapper) read = [[node.namespaceURI, node.tagName, attrs, read]]
      } else if ('data' in node) read = [{ comment: node.data }]
      for (const part of read) {
        if (typeof part === 'string' && typeof out.at(-1) === 'string')
          out.push(`${out.pop()}${part}`)
        else out.push(part)
      }
    }
    return out
  }
  return nodes(parse(html).childNodes)
}

/** What the model is given of a file. */
const viewOf = (html: string) => buildProjection(html, mapOf(html)).view

describe('hiding one thing after another, then showing it all', () => {
  const hide = (html: string, selected: string, label = LABEL) => {
    const [from, to] = spanOf(html, selected)
    return run(html, redactMarkPlan(html, mapOf(html), from, to, label))
  }
  const hidden = (html: string, [from, to]: [number, number]) =>
    isWithheld(html, mapOf(html), from, to)
  const showAll = (html: string, [from, to]: [number, number] = [0, html.length]) =>
    run(html, redactClearPlan(html, mapOf(html), from, to))

  it('a name, then the sentence around it: only the rest gets a mark, and all of it comes back', () => {
    const once = hide('<p>Call Jane now</p>', 'Jane', 'name')
    const inner: [number, number] = [3, once.length - 4]
    const twice = hide(once, once.slice(...inner), 'rest')
    expect(viewOf(twice)).not.toMatch(/Call|Jane|now/)
    // the name keeps the word the person gave it
    expect(viewOf(twice)).toContain('{{name}}')
    const all: [number, number] = [3, twice.length - 4]
    expect(hidden(twice, all)).toBe(true)
    expect(showAll(twice, all)).toBe('<p>Call Jane now</p>')
  })

  it.each([
    [
      '<p data-gx-redact="a">Call <span data-gx-redact="b">Jane</span> now</p>',
      '<p>Call Jane now</p>',
    ],
    [
      '<p data-gx-redact="a">See <a href="x.html" data-gx-redact-href="b">it</a></p>',
      '<p>See <a href="x.html">it</a></p>',
    ],
    ['<script data-gx-redact="a">f(/*gx:redact:b*/"x")</script>', '<script>f("x")</script>'],
  ])('marks inside a mark go as well: %s', (html, clean) => expect(showAll(html)).toBe(clean))

  it.each([
    ['its text hidden before', hide('<a href="page.html">Link</a>', 'Link')],
    ['at once', '<a href="page.html">Link</a>'],
  ])('a whole link hides its address too: %s', (_when, html) => {
    const out = hide(html, html)
    expect(viewOf(out)).not.toMatch(/page\.html|Link/)
    expect(hidden(out, [0, out.length])).toBe(true)
    expect(showAll(out)).toBe('<a href="page.html">Link</a>')
  })

  it('the start tag of a link alone hides its address too', () => {
    const out = hide('<a href="page.html">Link</a>', '<a href="page.html">')
    expect(viewOf(out)).not.toMatch(/page\.html|Link/)
  })

  it('a span of the page with values of its own stays when all of it is shown', () => {
    const html = '<span title="Note" class="big">Text</span>'
    const noted = hide(html, 'Note')
    const out = hide(noted, noted)
    expect(viewOf(out)).not.toMatch(/Note|big|Text/)
    expect(showAll(out)).toBe(html)
    // the same with the mark on the span itself
    const own = '<span title="Note" data-gx-redact-title="a" data-gx-redact="b">Text</span>'
    expect(showAll(own)).toBe('<span title="Note">Text</span>')
  })

  it('two strings of a script with the comma between them', () => {
    const html = '<script>f("x", "y", "")</script>'
    const out = hide(html, '"x", "y"')
    const args: [number, number] = [out.indexOf('/*gx'), out.indexOf(', "")')]
    expect(hidden(out, args)).toBe(true)
    expect(hidden(out, [args[0], out.indexOf(')<')])).toBe(true)
    expect(showAll(out, args)).toBe(html)
  })

  it('a hidden string never gets a second mark: what is open beside it is hidden', () => {
    const html = '<script>send(/*gx:redact:key*/"x")</script>'
    for (const selected of ['send(/*gx:redact:key*/"x"', 'send']) {
      const out = hide(html, selected)
      expect(out.match(/gx:redact:/g)).toHaveLength(1)
      expect(viewOf(out)).not.toContain('send')
    }
  })

  it('a comment among the words is hidden with them', () => {
    const html = `<p>Call <span data-gx-redact="a">Jane</span><!-- at home --> now</p>`
    const out = hide(html, html.slice(3, -4))
    expect(viewOf(out)).not.toMatch(/Call|Jane|home|now/)
    expect(showAll(out)).toBe('<p>Call Jane<!-- at home --> now</p>')
  })

  const whole = (html: string): [number, number] => [0, html.length]

  it.each([
    ['a list', '<select><option value="v1">First</option><option>Next</option></select>', 'v1'],
    [
      'a grouped list',
      '<select><optgroup label="G1">A<option>First</option></optgroup></select>',
      'G1',
    ],
    ['a drawing', '<svg><text x="30">Name</text><circle r="5"/></svg>', '30'],
    ['the title of a drawing', '<svg id="s1"><title>Name</title><g><path d="M0"/></g></svg>', 's1'],
    ['a formula', '<math id="m1"><mrow>Name<mi>x</mi></mrow><mn>5</mn></math>', 'm1'],
    [
      'words in a table outside a cell',
      '<div><table id="t1">Loose<tr><td>Cell</td></tr></table></div>',
      't1',
    ],
    ['a table', '<table id="t1"><caption>Cap</caption><tr><td>Cell</td></tr></table>', 't1'],
    ['a text field', '<div id="d1">Ask<textarea>Typed</textarea></div>', 'd1'],
    ['a style sheet', '<div id="d1">Ask<style>.red{}</style></div>', 'd1'],
    ['a page title', '<title id="h1">Name</title>', 'h1'],
    ['old plain text', '<div id="d1">Ask<xmp>Typed</xmp></div>', 'd1'],
    ['a template', '<div id="d1"><template>Typed<b>Bold</b></template></div>', 'd1'],
    ['a button', '<button id="b1">Press <i>here</i></button>', 'b1'],
  ])('%s keeps its shape when it is hidden step by step', (_what, html, first) => {
    const out = hide(hide(html, first), hide(html, first))
    expect(shape(out)).toEqual(shape(html))
    // nothing but tags, names and marks is left for the model
    const words = html.replace(/<[^>]*>/g, ' ').match(/\w+/g) ?? []
    for (const word of [first, ...words])
      expect(viewOf(out)).not.toMatch(new RegExp(`[">]${word}|${word}["<]`))
    expect(hidden(out, whole(out))).toBe(true)
    expect(showAll(out)).toBe(html)
  })

  it.each([
    ['<select><option value="one">First</option></select>', 'First'],
    ['<svg><text x="30">Name</text><circle r="5"/></svg>', 'Name'],
  ])('words where no span can stand hide the element that holds them: %s', (html, word) => {
    const out = hide(html, word)
    expect(shape(out)).toEqual(shape(html))
    expect(viewOf(out)).not.toContain(word)
    const at = out.indexOf(word)
    expect(hidden(out, [at, at + word.length])).toBe(true)
  })

  it('a part of a table between loose words is hidden itself, and has no span around it', () => {
    const html =
      '<div>Before<table><caption>Title</caption><tr>Loose<td>Cell</td></tr></table></div>'
    for (const part of ['<caption>Title</caption>', '<td>Cell</td>']) {
      const out = hide(html, part)
      expect(shape(out)).toEqual(shape(html))
      expect(viewOf(out)).not.toContain(part.replace(/<[^>]*>/g, ''))
      expect(viewOf(out)).toContain('Before')
    }
  })

  it.each([
    ['in an entity', '<span>A &amp; B</span>', 'amp', 'A {{L}} B'],
    ['from inside an entity', '<p>A &amp; B</p>', 'p; B', 'A {{L}}'],
    ['up to inside an entity', '<p>A &#128512; B</p>', 'A &#12', '{{L}} B'],
    ['an entity without its end', '<span>A &amp B</span><p>C</p>', 'am', '{{L}}C'],
    [
      'the same with a neighbour',
      '<span>A &copy B</span><p>C</p>',
      'py B</span><p>C',
      '{{L}}{{L}}',
    ],
    ['a span without attributes', '<p>A <span>B <b>C</b></span> D</p>', 'B <b>C</b>', ''],
    [
      'the same with its tags',
      '<p>A <span >B <b>C</b></span> D</p>',
      '<span >B <b>C</b></span>',
      '',
    ],
    ['a span around a list entry', '<ul><span><li>A</li></span><li>B</li></ul>', '<li>A</li>', ''],
    ['a span in a table', '<table><span>A</span><tr><td>B</td></tr></table>', 'A', ''],
  ])('hidden and shown again, the source is the first one: %s', (_what, html, selected, seen) => {
    const out = hide(html, selected, 'L')
    expect(shape(out)).toEqual(shape(html))
    expect(out).not.toBe(html)
    if (seen) expect(viewOf(out).replace(/<[^>]*>/g, '')).toBe(seen)
    expect(showAll(out)).toBe(html)
  })

  it('an entity with a capital X: all the words that are selected are hidden', () => {
    const html = '<span>A &#X1F600; B</span><p data-gx-redact="a">C</p><p>D</p>'
    const out = hide(html, 'F600; B</span><p data-gx-redact="a">C</p><p>D', 'L')
    expect(viewOf(out).replace(/<[^>]*>/g, '')).toBe('A {{L}}{{a}}{{L}}')
    const first = '<span>A &#X1F600; B</span><p>C</p><p>D</p>'
    expect(showAll(out)).toBe(first)
  })

  it('words that nothing can hold are not hidden in part: there is no plan', () => {
    const html = 'A &amp B<p data-gx-redact="a">C</p><p>D</p>'
    expect(redactMarkPlan(html, mapOf(html), html.indexOf('mp'), html.length - 4, 'L')).toBeNull()
  })

  it('text and a script shown together come back in one step', () => {
    const html = '<div><p data-gx-redact="a">Hello</p><script>f(/*gx:redact:b*/"hi")</script></div>'
    expect(showAll(html)).toBe('<div><p>Hello</p><script>f("hi")</script></div>')
  })
})

describe('whether a selection is all hidden', () => {
  const hidden = (html: string, selected: string) => {
    const [from, to] = spanOf(html, selected)
    return isWithheld(html, mapOf(html), from, to)
  }
  const TEXT = `<p>Call <span data-gx-redact="${LABEL}">${SECRET}</span> now</p>`
  const IMG = '<img src="x.png" alt="Jane" data-gx-redact-src="logo">'
  const CODE = `<script>f(/*gx:redact:key*/"${SECRET}", "open")</script>`

  it.each([
    ['the hidden words', TEXT, SECRET],
    ['some of them', TEXT, SECRET.slice(2, 5)],
    ['with the tags around them', TEXT, `<span data-gx-redact="${LABEL}">${SECRET}</span>`],
    ['with the blank after them', TEXT, `${SECRET}</span> `],
    ['a hidden value', IMG, 'x.png'],
    ['with its name and quotes', IMG, 'src="x.png"'],
    ['a hidden string', CODE, SECRET],
    ['with its quotes and mark', CODE, `/*gx:redact:key*/"${SECRET}"`],
  ])('yes: %s', (_what, html, selected) => expect(hidden(html, selected)).toBe(true))

  it.each([
    ['open words before', TEXT, `Call <span data-gx-redact="${LABEL}">${SECRET}`],
    ['open words after', TEXT, `${SECRET}</span> now`],
    ['nothing hidden', TEXT, 'now'],
    ['a value beside the hidden one', IMG, 'src="x.png" alt="Jane"'],
    ['the whole tag with an open value', IMG, IMG],
    ['a string beside the hidden one', CODE, `"${SECRET}", "open"`],
    ['a file without marks', `<p>${SECRET}</p>`, SECRET],
  ])('no: %s', (_what, html, selected) => expect(hidden(html, selected)).toBe(false))

  it.each([
    [TEXT, `Call <span data-gx-redact="${LABEL}">${SECRET}`],
    [IMG, IMG],
    [CODE, `"${SECRET}", "open"`],
  ])('hiding what is hidden only in part hides the rest: %s', (html, selected) => {
    const [from, to] = spanOf(html, selected)
    const out = run(html, redactMarkPlan(html, mapOf(html), from, to, 'more'))
    const view = buildProjection(out, mapOf(out)).view
    for (const words of [SECRET, 'x.png', 'Jane', 'open', 'Call']) expect(view).not.toContain(words)
  })
})
