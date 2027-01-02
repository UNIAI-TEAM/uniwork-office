import { useEffect, useRef, useState } from 'react'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import { Dropdown } from '@genoffice/ui'
import { t } from '../i18n/locale'
import { DIAGRAM_LANGUAGES, diagramLanguage, diagramSvgDataUrl, renderDiagram } from './diagrams'
import type { DiagramLanguage, DiagramResult } from './diagrams'

const LANGUAGES = [
  'plaintext',
  'bash',
  'c',
  'cpp',
  'csharp',
  'css',
  'diff',
  'dockerfile',
  'go',
  'graphql',
  'html',
  'java',
  'javascript',
  'json',
  'kotlin',
  'lua',
  'markdown',
  'objectivec',
  'php',
  'python',
  'r',
  'ruby',
  'rust',
  'scala',
  'scss',
  'sql',
  'swift',
  'typescript',
  'xml',
  'yaml',
  ...DIAGRAM_LANGUAGES,
].sort()

const RERENDER_DEBOUNCE_MS = 300

export function CodeBlockView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const [copied, setCopied] = useState(false)
  // a Mind turn locks the page and lets it go again while this view stays up
  const [editable, setEditable] = useState(editor.isEditable)
  useEffect(() => {
    const sync = () => setEditable(editor.isEditable)
    sync()
    editor.on?.('transaction', sync)
    return () => {
      editor.off?.('transaction', sync)
    }
  }, [editor])
  const copyTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const language = String(node.attrs.language ?? '') || 'plaintext'
  const diagramLang = diagramLanguage(language)
  const source = node.textContent

  const [rendered, setRendered] = useState<{
    language: DiagramLanguage
    result: DiagramResult
  } | null>(null)
  // a result for another language is stale the moment the fence is relabelled
  const diagram = rendered && rendered.language === diagramLang ? rendered.result : null
  const hasDiagramRef = useRef(false)
  hasDiagramRef.current = diagram !== null
  const [caretInside, setCaretInside] = useState(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!diagramLang) return
    const update = () => {
      const pos = getPos()
      if (pos === undefined) return
      // size from the live document: the `node` prop lags one render behind a paste/IME commit
      const current = editor.state.doc.nodeAt(pos)
      if (!current) return
      const { from, to } = editor.state.selection
      setCaretInside(from >= pos && to <= pos + current.nodeSize)
    }
    update()
    editor.on('selectionUpdate', update)
    return () => {
      editor.off('selectionUpdate', update)
    }
  }, [editor, getPos, diagramLang])

  useEffect(() => {
    if (!diagramLang || !source.trim()) {
      setRendered(null)
      return
    }
    let cancelled = false
    // first paint right away, then debounce while the user types
    const delay = hasDiagramRef.current ? RERENDER_DEBOUNCE_MS : 0
    const timer = window.setTimeout(() => {
      void renderDiagram(diagramLang, source).then((result) => {
        if (!cancelled) setRendered({ language: diagramLang, result })
      })
    }, delay)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [diagramLang, source])

  const copy = () => {
    void navigator.clipboard
      .writeText(node.textContent)
      .then(() => {
        if (!mountedRef.current) return
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        setCopied(true)
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null
          setCopied(false)
        }, 1500)
      })
      .catch(() => {})
  }

  const editSource = () => {
    const pos = getPos()
    if (pos === undefined || !editor.isEditable) return
    editor
      .chain()
      .focus()
      .setTextSelection(pos + node.nodeSize - 1)
      .run()
  }

  const hasPicture = diagram?.ok === true
  const showSource = !hasPicture || caretInside
  const error = diagram && !diagram.ok && source.trim() ? diagram.error : null

  const className = [
    'md-codeblock',
    diagramLang && 'md-diagram',
    !showSource && 'md-diagram-collapsed',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <NodeViewWrapper className={className} data-diagram={hasPicture ? 'rendered' : undefined}>
      <div className="md-codeblock-bar" contentEditable={false}>
        <Dropdown
          className="md-codeblock-lang"
          value={LANGUAGES.includes(language) ? language : 'plaintext'}
          disabled={!editable}
          options={LANGUAGES.map((lang) => ({ value: lang, label: lang }))}
          onPick={(lang) => updateAttributes({ language: lang === 'plaintext' ? null : lang })}
        />
        <button
          type="button"
          className="md-codeblock-copy"
          onClick={copy}
          aria-live="polite"
          aria-label={copied ? t('codeCopied') : t('codeCopy')}
        >
          {copied ? t('codeCopied') : t('codeCopy')}
        </button>
      </div>
      <pre>
        <NodeViewContent<'code'> as="code" />
      </pre>
      {error && <DiagramError error={error} />}
      {diagram?.ok && <DiagramPreview svg={diagram.svg} onClick={editSource} />}
    </NodeViewWrapper>
  )
}

/**
 * A diagram that does not parse: the localised sentence leads, the parser's own (English) message
 * stays one click away as technical detail.
 */
export function DiagramError({ error }: { error: string }) {
  return (
    <div className="md-diagram-error" contentEditable={false}>
      <p className="md-diagram-error-lead">{t('mermaidError')}</p>
      <details className="md-diagram-error-details">
        <summary>{t('mermaidErrorDetails')}</summary>
        <pre>{error}</pre>
      </details>
    </div>
  )
}

/** Rendered diagram as an <img>: the SVG markup never enters the editor DOM */
export function DiagramPreview({ svg, onClick }: { svg: string; onClick?: () => void }) {
  return (
    <div
      className="md-diagram-preview"
      contentEditable={false}
      onClick={onClick}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onClick()
        }
      }}
      role="button"
      tabIndex={0}
    >
      <img src={diagramSvgDataUrl(svg)} alt={t('insertDiagram')} draggable={false} />
    </div>
  )
}
