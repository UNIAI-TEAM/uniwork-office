import { contextBridge, ipcRenderer } from 'electron'
const invoke = (name: string, input?: unknown) => ipcRenderer.invoke('note:' + name, input)
const value = async (name: string, input?: unknown) => {
  const r = await invoke(name, input)
  if (!r.ok) throw Error(r.error)
  return r.value
}
contextBridge.exposeInMainWorld('uniNote', {
  load: async () => {
    const r = await invoke('load')
    return r.ok ? { ok: true, ...r.value } : r
  },
  save: async (input: unknown) => {
    const r = await invoke('save', input)
    return r.ok ? { ok: true, note: r.value } : r
  },
  dirty: (v: boolean, draft?: unknown) => ipcRenderer.send('note:dirty', v === true, draft),
  onLock: (fn: (held: boolean) => void) => {
    const listen = (_: unknown, held: boolean) => fn(held === true)
    ipcRenderer.on('note:lock', listen)
    return () => ipcRenderer.off('note:lock', listen)
  },
  membership: () => value('membership'),
  mentions: (q: string, include: boolean) => value('mentions', { q, include }),
  asset: (id: string) => value('asset', id),
  upload: (input: unknown) => value('upload', input),
})
