// A stand-in that answers every read and call. No imports: a vi.mock factory loads this file while
// the module graph does.
/** every property is another one, every call answers with one: the grid that is not there */
export function anything(): unknown {
  const known = new Map<PropertyKey, unknown>()
  const node: unknown = new Proxy(function stub() {}, {
    get: (_target, name) => {
      if (name === 'then') return undefined
      // a stage of the grid that is never reached
      if (name === 'onStage') return () => new Promise(() => {})
      if (name === Symbol.toPrimitive) return () => ''
      if (name === Symbol.iterator) return function* () {}
      if (!known.has(name)) known.set(name, anything())
      return known.get(name)
    },
    apply: () => node,
    construct: () => node as object,
  })
  return node
}
