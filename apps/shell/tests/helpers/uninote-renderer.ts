/**
 * Runs the real UniNote renderer (tools/uninote/renderer) in jsdom. The editor packages come from
 * the pinned UniWork checkout, which this repo does not install, so they are replaced by the
 * smallest stand-ins that keep the calls the renderer makes into them.
 */
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'esbuild'
import { JSDOM } from 'jsdom'

const renderer = fileURLToPath(new URL('../../../../tools/uninote/renderer', import.meta.url))

const pass = 'export const $ = ({ children }) => children ?? null'
const stubs: Record<string, string> = {
  'react-i18next': `export const useTranslation = () => ({ t: (k) => k, i18n: { language: 'vi' } })`,
  '@tanstack/react-query': `export class QueryClient {}
    ${pass.replace('$', 'QueryClientProvider')}`,
  'lucide-react': [
    'Ellipsis',
    'Eye',
    'History',
    'MessageSquare',
    'PanelRight',
    'Star',
    'TriangleAlert',
    'Users',
  ]
    .map((n) => `export const ${n} = () => null`)
    .join('\n'),
  '@uniwork/core/i18n': `export const initI18n = () => {}
    export const setLocale = async () => {}`,
  '@uniwork/core/types/document': `export const DocumentSchema = { parse: (x) => x }`,
  // keeps what the page hands the editor, so a test can say what the editor would
  '@uniwork/views/documents/document-editor': `export const DocumentEditor = (props) => {
    window.pageEditor = props
    return null }`,
  // web's conflict dialog, down to what the page hands it
  '@uniwork/views/documents/conflict-dialog': `import React from 'react'
    export const DocumentConflictDialog = ({ pending, onOpenChange, onKeepMine, onConfirmKeepMine, onLoadServer }) =>
      React.createElement('div', { 'data-conflict': true, 'data-pending': String(!!pending) },
        React.createElement('button', { onClick: () => onOpenChange(false) }, 'putAside'),
        React.createElement('button', { onClick: onKeepMine }, 'readBase'),
        React.createElement('button', { onClick: onConfirmKeepMine }, 'keepMine'),
        React.createElement('button', { onClick: onLoadServer }, 'loadServer'))`,
  // Makes the same hook calls as the web header, which the build redirects to page-header-context.
  '@uniwork/views/documents/document-page-header': `
    import React from 'react'
    import { useDocumentPageMetadata, useDocumentShares, useMembers } from './page-header-context'
    export function DocumentPageHeader() {
      const m = useDocumentPageMetadata()
      const author = useMembers().data[0]?.display_name
      const shares = useDocumentShares()
      return React.createElement(React.Fragment, null,
        React.createElement('textarea', {
          'data-title': true, value: m.title, onChange: (e) => m.changeTitle(e.target.value) }),
        React.createElement('button', { onClick: () => m.changeIcon('🔥') }, 'pickIcon'),
        author ? React.createElement('span', { 'data-author': true }, author) : null,
        shares.isPending ? null : React.createElement('span', { 'data-access': true },
          shares.data.shares.length ? 'shared' : 'private'))
    }`,
  '@uniwork/views/layout/header-actions-slot': `${pass.replace('$', 'HeaderActionsSlotProvider')}
    export const HeaderActionsMenuItems = () => null`,
  // web's bar, down to what the page hands it: the header actions, "Chi tiết" and the menu
  '@uniwork/views/documents/document-bar': `import React from 'react'
    import { DocumentHeaderActions } from './header-actions'
    export const DocumentBar = ({ doc, menu, onDetails, saveState }) =>
      React.createElement(React.Fragment, null,
        saveState,
        React.createElement('nav', { 'data-path': (doc.breadcrumbs ?? []).map((c) => c.title).join('/') }),
        React.createElement(DocumentHeaderActions),
        React.createElement('button', { 'aria-label': 'Chi tiết', onClick: onDetails }),
        menu)`,
  // web's read-only strips, down to what the page hands them
  '@uniwork/views/common/notice': `import React from 'react'
    export const Notice = ({ children }) => React.createElement('div', { 'data-notice': true }, children)`,
  '@uniwork/views/documents/document-readonly-copy': `export const readonlyKeys = (canComment) => ({
    description: 'documents.detail.readonly_' + (canComment ? 'comment_' : '') + 'description' })`,
  '@uniwork/views/documents/edit-lock-copy':
    'export const lostCopyKey = (reason) => "lost:" + reason',
  '@uniwork/views/documents/document-edit-lock-banner': `import React from 'react'
    export const DocumentEditLockBanner = ({ view, onEditHere, onEditNow }) =>
      React.createElement('div', { 'data-lock': view.kind, 'data-lost': view.lost?.reason }, view.holderName ?? '',
        view.kind === 'selfElsewhere' ? React.createElement('button', { onClick: onEditHere }, 'editHere') : null,
        view.kind === 'unheld' ? React.createElement('button', { onClick: onEditNow }, 'editNow') : null)`,
  '@uniwork/ui/brand/mind-mark': `export const MindMark = () => null`,
  '@uniwork/views/documents/document-fullscreen': `export const useDocumentFullscreen = () => ({ on: false })`,
  '@uniwork/views/documents/document-save-indicator': `import React from 'react'
    export const DocumentSaveIndicator = ({ state, onResolveConflict }) =>
      React.createElement('button', { 'data-save': state.phase, onClick: onResolveConflict }, 'resolve')`,
  '@uniwork/views/documents/page-outline': `export const PageOutline = () => null`,
  '@uniwork/views/documents/page-toolbar/floating-page-toolbar': `export const FloatingPageToolbarHost = () => null`,
  '@uniwork/views/documents/page-toolbar/use-page-save-request': `export const usePageSaveRequest = () => () => {}`,
  '@uniwork/views/navigation': `export const NavigationProvider = ({ value, children }) => {
    window.pageNavigation = value
    return children ?? null }`,
  '@uniwork/ui/hooks/use-media-query': `export const useMediaQuery = () => false`,
  '@uniwork/ui/components/ui/button': `import React from 'react'
    export const Button = ({ variant, size, ...props }) => React.createElement('button', props)`,
  '@uniwork/ui/components/ui/dropdown-menu': `import React from 'react'
    export const DropdownMenu = ({ children }) => children
    export const DropdownMenuContent = DropdownMenu
    export const DropdownMenuTrigger = () => null
    export const DropdownMenuItem = ({ children, onClick }) =>
      React.createElement('button', { 'data-menu': true, onClick }, children)`,
}

const stubPlugin: Plugin = {
  name: 'uniwork-stubs',
  setup(b) {
    b.onResolve({ filter: /\.css$/ }, (a) => ({ path: a.path, namespace: 'css' }))
    b.onLoad({ filter: /.*/, namespace: 'css' }, () => ({ contents: '' }))
    b.onResolve({ filter: /.*/ }, (a) =>
      a.path in stubs ? { path: a.path, namespace: 'stub' } : null,
    )
    b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({
      contents: stubs[a.path],
      resolveDir: renderer,
      loader: 'js',
    }))
  },
}

let bundled: Promise<string> | undefined
const bundle = () =>
  (bundled ??= build({
    entryPoints: [renderer + '/main.tsx'],
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [stubPlugin],
  }).then((r) => r.outputFiles[0]!.text))

export async function openUniNote(bridge: Record<string, unknown>) {
  const code = await bundle()
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://uninote.invalid/index.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const win = dom.window
  Object.assign(win, { uniNote: bridge })
  Object.defineProperty(win.crypto, 'randomUUID', { value: () => 'key' })
  win.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  // "discard your changes?" is answered yes
  win.confirm = () => true
  win.eval(code)
  const doc = win.document
  return {
    doc,
    /** what the web's back arrow would call */
    navigation: () =>
      (win as unknown as { pageNavigation: { back(): void; push(path: string): void } })
        .pageNavigation,
    close: () => win.close(),
    /** what the web's editor calls back */
    editor: () =>
      (
        win as unknown as {
          pageEditor: {
            editable: boolean
            onChange(content: unknown): void
            onPendingUploadsChange(pending: { uploading: number; failed: number }): void
          }
        }
      ).pageEditor,
    type(selector: string, value: string) {
      const el = doc.querySelector(selector) as HTMLTextAreaElement
      const proto = Object.getPrototypeOf(el) as object
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
      el.dispatchEvent(new win.Event('input', { bubbles: true }))
      el.dispatchEvent(new win.Event('change', { bubbles: true }))
    },
    press(label: string) {
      const button = [...doc.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === label || b.textContent === label,
      )
      if (!button) throw Error('No button ' + label)
      button.click()
    },
    keyDown(selector: string) {
      doc
        .querySelector(selector)!
        .dispatchEvent(new win.KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    },
    saveShortcut() {
      win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 's', ctrlKey: true }))
    },
  }
}
