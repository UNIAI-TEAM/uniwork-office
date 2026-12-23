import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFObjectCopier,
  PDFPage,
  PDFPageLeaf,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib'
import type { PDFObject } from 'pdf-lib'

const name = PDFName.of
const widget = name('Widget')
const asDict = (obj: PDFObject | undefined) => (obj instanceof PDFDict ? obj : undefined)
const items = (obj: PDFObject | undefined) => (obj instanceof PDFArray ? obj.asArray() : [])

// A default appearance usually names just a font. Subset that dictionary only when
// each appearance stream has its own resources and no rich text needs font fallback.
function copyDefaults(form: PDFDict, result: PDFDict, fields: Set<PDFDict>) {
  for (const key of ['DA', 'Q', 'NeedAppearances', 'DR']) {
    const value = form.get(name(key))
    if (value) result.set(name(key), value)
  }
  const dr = asDict(form.lookup(name('DR')))
  const fonts = asDict(dr?.lookup(name('Font')))
  if (!dr || !fonts || !form.has(name('DA'))) return
  const used = new Set<PDFName>()
  const ownResources = (obj: PDFObject | undefined): boolean => {
    if (obj instanceof PDFStream) return !!asDict(obj.dict.lookup(name('Resources')))
    return (
      obj instanceof PDFDict &&
      obj.values().every((v) => {
        const stream = form.context.lookup(v)
        return stream instanceof PDFStream && !!asDict(stream.dict.lookup(name('Resources')))
      })
    )
  }
  for (const field of [form, ...fields]) {
    const da = field.lookup(name('DA'))
    if (da instanceof PDFString || da instanceof PDFHexString) {
      // PDF names terminate at whitespace or a delimiter; keep all named operands.
      const operators = Array.from(da.asBytes(), (b) => String.fromCharCode(b)).join('')
      for (const token of operators.matchAll(/\/([^\s()[\]<>/%{}]+)/g)) {
        used.add(name(token[1]!.replace(/#[0-9a-f]{2}/gi, (s) => s.toUpperCase())))
      }
    } else if (da) return
    if (field.has(name('RV')) || field.has(name('DS'))) return
    const ap = asDict(field.lookup(name('AP')))
    if (ap && !ap.values().every((v) => ownResources(form.context.lookup(v)))) return
  }
  if (!used.size) return // missing DA: keep the reader's font fallback choices
  const subset = fonts.context.obj({})
  for (const [key, value] of fonts.entries()) if (used.has(key)) subset.set(key, value)
  if (!subset.keys().length) return
  const resources = dr.clone()
  resources.set(name('Font'), subset)
  result.set(name('DR'), resources)
}

/** Only mutate this extraction's private, freshly loaded source, before following
 * widget Parent/Kids links. Otherwise even invisible sibling pages are serialized. */
function selectedForm(src: PDFDocument, selected: Set<PDFDict>): PDFDict | undefined {
  const ctx = src.context
  const form = asDict(src.catalog.lookup(name('AcroForm')))
  const roots = items(form?.lookup(name('Fields')))
  const parents = new Map<PDFDict, PDFDict | undefined>()
  const refs = new Map<PDFDict, PDFRef>()
  const pending = roots.map((obj) => ({ obj, parent: undefined as PDFDict | undefined }))
  while (pending.length) {
    const { obj, parent } = pending.pop()!
    const field = asDict(ctx.lookup(obj))
    if (!field || parents.has(field)) continue
    parents.set(field, parent)
    if (obj instanceof PDFRef) refs.set(field, obj)
    for (const child of items(field.lookup(name('Kids'))))
      pending.push({ obj: child, parent: field })
  }

  const kept = new Set<PDFDict>()
  for (const annot of selected) {
    let field: PDFDict | undefined = annot
    while (field && !kept.has(field)) {
      kept.add(field)
      // A widget not registered in /Fields can still describe a usable field.
      if (!parents.has(field)) {
        const parent = field.get(name('Parent'))
        const dict = asDict(ctx.lookup(parent))
        parents.set(field, dict)
        if (dict && parent instanceof PDFRef) refs.set(dict, parent)
      }
      field = parents.get(field)
    }
  }
  const ref = (dict: PDFDict) => {
    let value = refs.get(dict)
    if (!value) {
      value = ctx.getObjectRef(dict) ?? ctx.register(dict)
      refs.set(dict, value)
    }
    return value
  }
  const inherited = (field: PDFDict, key: string) => {
    let node: PDFDict | undefined = field
    const seen = new Set<PDFDict>()
    while (node && !seen.has(node)) {
      const value = node.lookup(name(key))
      if (value) return value
      seen.add(node)
      node = parents.get(node)
    }
  }
  const result = ctx.obj({})
  const top = new Set<PDFRef>()
  // Preserve source field order even when the output pages are reordered.
  for (const root of roots) {
    const field = asDict(ctx.lookup(root))
    if (field && kept.has(field)) top.add(ref(field))
  }
  for (const field of kept) {
    const parent = parents.get(field)
    if (parent) field.set(name('Parent'), ref(parent))
    else {
      field.delete(name('Parent'))
      top.add(ref(field))
    }
    const kids = items(field.lookup(name('Kids')))
    const retained = kids.flatMap((v, i) => {
      const child = asDict(ctx.lookup(v))
      return child && kept.has(child) && parents.get(child) === field ? [{ child, i }] : []
    })
    if (kids.length) field.set(name('Kids'), ctx.obj(retained.map(({ child }) => ref(child))))
    const type = inherited(field, 'FT')
    for (const key of ['V', 'DV']) {
      // A signature may also be inherited from a nonterminal.
      const value = asDict(field.lookup(name(key)))
      if (
        type === name('Sig') ||
        value?.has(name('ByteRange')) ||
        value?.lookup(name('Type')) === name('Sig')
      ) {
        field.delete(name(key))
      }
    }
    if (
      type === name('Btn') &&
      retained.length &&
      retained.length < kids.length &&
      retained.every(
        ({ child }) => child.lookup(name('Subtype')) === widget && !child.has(name('T')),
      )
    ) {
      const options = items(inherited(field, 'Opt'))
      if (options.length === kids.length)
        field.set(name('Opt'), ctx.obj(retained.map(({ i }) => options[i]!)))
      const states = retained.map(({ child }) =>
        asDict(asDict(child.lookup(name('AP')))?.lookup(name('N'))),
      )
      if (states.every((s) => !!s)) {
        for (const key of ['V', 'DV']) {
          const value = inherited(field, key)
          if (value instanceof PDFName && !states.some((s) => s?.has(value)))
            field.set(name(key), name('Off'))
        }
      }
    }
  }
  // Reset/submit actions can also reference fields outside the selection.
  for (const [field, fieldRef] of refs) if (!kept.has(field)) ctx.assign(fieldRef, PDFNull)
  if (!top.size) return
  result.set(name('Fields'), ctx.obj([...top]))
  if (form) {
    copyDefaults(form, result, kept)
    const order = items(form.lookup(name('CO'))).flatMap((v) => {
      const field = asDict(ctx.lookup(v))
      return field && kept.has(field) ? [ref(field)] : []
    })
    if (order.length) result.set(name('CO'), ctx.obj(order))
  }
  return result
}

export async function extractPagesBytes(bytes: Uint8Array, indices: number[]): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes, { updateMetadata: false })
  const out = await PDFDocument.create()
  const pages = src.getPages()
  const selected = new Set(indices.filter((i) => Number.isInteger(i) && i >= 0 && i < pages.length))
  // A page tree can list one page object twice: omit only objects no selected page uses.
  const omitted = new Set(pages.map((p) => p.ref))
  for (const i of selected) omitted.delete(pages[i]!.ref)
  const onOmittedPage = (dest: PDFObject | undefined) => {
    const target = items(dest)[0]
    return target instanceof PDFRef && omitted.has(target)
  }
  const widgets = new Set<PDFDict>()
  for (const [i, page] of pages.entries()) {
    if (!selected.has(i)) {
      // Other annotations (e.g. an internal link destination) can also refer to
      // an excluded page. Never pull its content into the new physical file.
      if (omitted.has(page.ref)) src.context.assign(page.ref, PDFNull)
      continue
    }
    const annots = page.node.Annots()
    for (let j = 0; annots && j < annots.size(); j++) {
      const item = annots.get(j)
      const annot = asDict(src.context.lookup(item))
      if (!annot) continue
      // Keep the link geometry, but a local target outside this extract no longer exists.
      if (onOmittedPage(annot.lookup(name('Dest')))) annot.delete(name('Dest'))
      const action = asDict(annot.lookup(name('A')))
      if (action?.lookup(name('S')) === name('GoTo') && onOmittedPage(action.lookup(name('D')))) {
        annot.delete(name('A'))
      }
      if (annot.lookup(name('Subtype')) !== widget) continue
      if (!(item instanceof PDFRef)) annots.set(j, src.context.register(annot))
      annot.set(name('P'), page.ref)
      widgets.add(annot)
    }
  }
  const form = selectedForm(src, widgets)
  const copier = PDFObjectCopier.for(src.context, out.context)
  for (const i of selected) {
    const ref = copier.copy(pages[i]!.ref)
    const leaf = out.context.lookup(ref)
    if (!(leaf instanceof PDFPageLeaf)) throw new Error('Could not copy selected page')
    out.addPage(PDFPage.of(leaf, ref, out))
  }
  if (form) out.catalog.set(name('AcroForm'), out.context.register(copier.copy(form)))
  return out.save({ useObjectStreams: false })
}
