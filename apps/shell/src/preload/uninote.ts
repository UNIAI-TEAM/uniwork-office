import { contextBridge, ipcRenderer } from 'electron'
const invoke = (name: string, input?: unknown) => ipcRenderer.invoke('note:' + name, input)
const value = async (name: string, input?: unknown) => {
  const r = await invoke(name, input)
  if (!r.ok) throw Error(r.error)
  return r.value
}
// the page reads the theme once, at load; a tab outlives a change of it
ipcRenderer.on('note:dark', (_, dark: unknown) =>
  document.documentElement.classList.toggle('dark', dark === true),
)
contextBridge.exposeInMainWorld('uniNote', {
  latest: () => value('latest'),
  load: async () => {
    const r = await invoke('load')
    return r.ok ? { ok: true, ...r.value } : r
  },
  save: async (input: unknown) => {
    const r = await invoke('save', input)
    return r.ok ? { ok: true, note: r.value } : r
  },
  actions: {
    details: () => value('actions:details'),
    discussion: () => value('actions:discussion'),
    post: (body: string) => value('actions:post', body),
    history: (cursor?: string) => value('actions:history', cursor),
    access: () => value('actions:access'),
    people: (query: string) => value('actions:people', query),
    invite: (query: string, person: string) => value('actions:invite', { query, person }),
  },
  dirty: (v: boolean, draft?: unknown) => ipcRenderer.send('note:dirty', v === true, draft),
  editHere: () => value('editHere'),
  onLock: (fn: (held: boolean, holder?: unknown) => void) => {
    const listen = (_: unknown, held: boolean, holder?: unknown) => fn(held === true, holder)
    ipcRenderer.on('note:lock', listen)
    return () => ipcRenderer.off('note:lock', listen)
  },
  back: (folderId?: string) => ipcRenderer.send('note:back', folderId),
  onFlush: (fn: () => Promise<boolean>) => {
    const answer = (saved: boolean) => ipcRenderer.send('note:flushed', saved === true)
    const listen = () => void fn().then(answer, () => answer(false))
    ipcRenderer.on('note:flush', listen)
    return () => ipcRenderer.off('note:flush', listen)
  },
  onHold: (fn: (hold: boolean) => void) => {
    const listen = (_: unknown, hold: unknown) => fn(hold === true)
    ipcRenderer.on('note:hold', listen)
    return () => ipcRenderer.off('note:hold', listen)
  },
  onRenamed: (fn: (note: unknown) => void) => {
    const listen = (_: unknown, note: unknown) => fn(note)
    ipcRenderer.on('note:renamed', listen)
    return () => ipcRenderer.off('note:renamed', listen)
  },
  onLanguage: (fn: (language: string) => void) => {
    const listen = (_: unknown, language: unknown) => fn(language === 'vi' ? 'vi' : 'en')
    ipcRenderer.on('app:language-changed', listen)
    return () => ipcRenderer.off('app:language-changed', listen)
  },
  askMind: () => ipcRenderer.send('note:mind'),
  star: () => value('star'),
  setStar: (on: boolean) => value('setStar', on === true),
  headerDetails: () => value('headerDetails'),
  membership: () => value('membership'),
  mentions: (q: string, include: boolean) => value('mentions', { q, include }),
  asset: (id: string) => value('asset', id),
  upload: (input: unknown) => value('upload', input),
})
