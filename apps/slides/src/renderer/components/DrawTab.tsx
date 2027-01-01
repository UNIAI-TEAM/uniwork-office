import React, { useLayoutEffect, useRef } from 'react'
import { InkPenBarrel, InkPenMenuIcon, InkPenProperties, InkPenRule } from '@genoffice/ui'
import { HIGHLIGHTER_ALPHA, isPenKind, type InkPenKind, type InkTool } from '../ink'
import { defaultInkColor, newInkPreset } from '../ink-presets'
import { colorsFor, widthsFor, type InkPreset } from '@genoffice/ui/ink-presets'
import { useI18n } from '../i18n/locale'
import { BIG, Group, RbCaret, closeSiblingPanels, type RibbonPanelKey } from './ribbon-shared'
import { IconCursor, IconEraser, IconPalette, IconPlus, IconTrash } from './icons'

/** which Draw-tab popup is open: one pen slot's properties, or the Add menu */
export type PenPanel = `slot:${string}` | 'add'

interface DrawTabProps {
  hasDoc: boolean
  tool: InkTool
  onTool: (tool: InkTool) => void
  presets: InkPreset[]
  activeId: string
  onPresets: (presets: InkPreset[]) => void
  onActivate: (id: string) => void
  inkCount: number
  onClearAll: () => void
  panel: PenPanel | null
  setPanel: (panel: PenPanel | null) => void
  closePanels: (keep: RibbonPanelKey[]) => void
}

/**
 * Draw tab, same model as apps/docs: a row of remembered pens, each with its own
 * kind / color / thickness. Clicking a slot arms that pen, clicking the armed
 * slot opens its properties; Add appends a pen, highlighter or pencil.
 */
export function RibbonDrawTab({
  hasDoc,
  tool,
  onTool,
  presets,
  activeId,
  onPresets,
  onActivate,
  inkCount,
  onClearAll,
  panel,
  setPanel,
  closePanels,
}: DrawTabProps) {
  const { t } = useI18n()
  const colorInputs = useRef(new Map<string, HTMLInputElement>())
  const panelRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const popup = panelRef.current
    const anchor = popup?.parentElement
    if (!popup || !anchor) return
    // Keep the ribbon's CSS anchor placement and flip rules. Only constrain
    // the panel's height so either side of the trigger can fit a scrolling body.
    const fit = () => {
      const r = anchor.getBoundingClientRect()
      const zoom = anchor.offsetHeight > 0 ? r.height / anchor.offsetHeight : 1
      const available = Math.max(r.top - 10, window.innerHeight - r.bottom - 10, 0)
      popup.style.maxHeight = `${available / (zoom || 1)}px`
    }
    fit()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    observer?.observe(anchor)
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', fit)
      window.removeEventListener('scroll', fit, true)
    }
  }, [panel])
  const drawing = isPenKind(tool)
  const kindLabel = (kind: InkPenKind) =>
    kind === 'highlighter'
      ? t('ribbonHighlighter')
      : kind === 'pencil'
        ? t('ribbonPencil')
        : t('ribbonPen')
  const update = (id: string, patch: Partial<InkPreset>) =>
    onPresets(presets.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  const remove = (id: string) => {
    const rest = presets.filter((p) => p.id !== id)
    onPresets(rest)
    if (id === activeId) {
      onActivate(rest[0]!.id)
      if (drawing) onTool(rest[0]!.kind)
    }
    setPanel(null)
  }
  const add = (kind: InkPenKind) => {
    const preset = newInkPreset(kind)
    onPresets([...presets, preset])
    onActivate(preset.id)
    onTool(kind)
    setPanel(null)
  }
  const pickSlot = (preset: InkPreset) => {
    if (drawing && preset.id === activeId) {
      setPanel(panel === `slot:${preset.id}` ? null : `slot:${preset.id}`)
      return
    }
    setPanel(null)
    onActivate(preset.id)
    onTool(preset.kind)
  }
  const onTriggerDown = (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation()
    closeSiblingPanels(e, closePanels, 'pen')
  }

  return (
    <>
      <Group label={t('ribbonGroupDrawTools')}>
        <button
          className={`rb-big ${tool === 'select' ? 'active' : ''}`}
          aria-pressed={tool === 'select'}
          disabled={!hasDoc}
          data-tip={t('ribbonSelectTip')}
          onClick={() => {
            setPanel(null)
            onTool('select')
          }}
        >
          <span className="rb-big-icon">
            <IconCursor size={BIG} />
          </span>
          <span>{t('ribbonGroupSelect')}</span>
        </button>
        <button
          className={`rb-big ${tool === 'eraser' ? 'active' : ''}`}
          aria-pressed={tool === 'eraser'}
          disabled={!hasDoc}
          data-tip={t('ribbonEraserTip')}
          onClick={() => {
            setPanel(null)
            onTool(tool === 'eraser' ? 'select' : 'eraser')
          }}
        >
          <span className="rb-big-icon">
            <IconEraser size={BIG} />
          </span>
          <span>{t('ribbonEraser')}</span>
        </button>
      </Group>
      <div className="ribbon-sep" />
      <div className="ribbon-group">
        <div className="ribbon-group-items ink-pens">
          {presets.map((preset) => {
            const armed = drawing && preset.id === activeId
            const open = panel === `slot:${preset.id}`
            const widths = widthsFor(preset.kind)
            const colors = colorsFor(preset.kind)
            return (
              <div key={preset.id} className="rb-drop-wrap">
                <button
                  className={`ink-pen-slot ${armed ? 'active' : ''}`}
                  disabled={!hasDoc}
                  data-tip={`${kindLabel(preset.kind)} · #${preset.color}`}
                  aria-label={kindLabel(preset.kind)}
                  aria-pressed={armed}
                  aria-expanded={open}
                  onMouseDown={onTriggerDown}
                  onClick={() => pickSlot(preset)}
                >
                  {/* a tray pen, its writing end in the pen's ink */}
                  <span
                    className="ink-pen-glyph"
                    style={{ '--ink-pen-color': `#${preset.color}` } as React.CSSProperties}
                  >
                    <InkPenBarrel kind={preset.kind} />
                  </span>
                  {armed && (
                    <span className="ink-pen-caret" aria-hidden="true">
                      <RbCaret />
                    </span>
                  )}
                </button>
                {/* lives outside the popup: the native picker blurs the window, which
                    dismisses the popup, and an unmounted input would tear the picker down */}
                <input
                  ref={(el) => {
                    if (el) colorInputs.current.set(preset.id, el)
                    else colorInputs.current.delete(preset.id)
                  }}
                  type="color"
                  className="ink-pen-color-input"
                  tabIndex={-1}
                  aria-hidden="true"
                  value={`#${preset.color}`}
                  onChange={(e) =>
                    update(preset.id, { color: e.target.value.slice(1).toUpperCase() })
                  }
                />
                {open && (
                  <div
                    ref={panelRef}
                    className="rb-drop rb-menu-scroll ink-pen-pop ink-pen-props"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <InkPenProperties
                      kind={preset.kind}
                      color={preset.color}
                      width={preset.width}
                      highlighterAlpha={HIGHLIGHTER_ALPHA}
                      widths={widths}
                      colors={colors}
                      thicknessLabel={t('ribbonInkThickness')}
                      colorsLabel={t('ribbonInkColors')}
                      widthTip={(w) => t('ribbonInkWidthTip', { w })}
                      onWidth={(width) => update(preset.id, { width })}
                      onColor={(color) => update(preset.id, { color })}
                    >
                      <button
                        className="ink-pen-item ink-pen-more"
                        onClick={() => colorInputs.current.get(preset.id)?.click()}
                      >
                        <IconPalette size={16} />
                        {t('ribbonMoreColors')}
                      </button>
                      <InkPenRule />
                      <button
                        className="ink-pen-item ink-pen-delete"
                        disabled={presets.length <= 1}
                        onClick={() => remove(preset.id)}
                      >
                        <IconTrash size={16} />
                        {t('ribbonInkDelete')}
                      </button>
                    </InkPenProperties>
                  </div>
                )}
              </div>
            )
          })}
          <div className="rb-drop-wrap">
            <button
              className={`rb-big ink-pen-add ${panel === 'add' ? 'active' : ''}`}
              disabled={!hasDoc}
              data-tip={t('ribbonInkAddTip')}
              aria-expanded={panel === 'add'}
              onMouseDown={onTriggerDown}
              onClick={() => setPanel(panel === 'add' ? null : 'add')}
            >
              <span className="rb-big-icon">
                <IconPlus size={BIG} />
                <RbCaret />
              </span>
              <span>{t('ribbonInkAdd')}</span>
            </button>
            {panel === 'add' && (
              <div
                ref={panelRef}
                className="rb-drop rb-menu-scroll ink-pen-pop ink-pen-props"
                onMouseDown={(e) => e.stopPropagation()}
              >
                {(['pen', 'highlighter', 'pencil'] as const).map((kind) => (
                  <button
                    key={kind}
                    className="ink-pen-item"
                    style={
                      { '--ink-pen-color': `#${defaultInkColor(kind)}` } as React.CSSProperties
                    }
                    onClick={() => add(kind)}
                  >
                    <InkPenMenuIcon kind={kind} />
                    {kindLabel(kind)}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="ribbon-group-label">{t('ribbonGroupPens')}</div>
      </div>
      <div className="ribbon-sep" />
      <Group label={t('ribbonGroupClear')}>
        <button
          className="rb-big"
          disabled={!hasDoc || inkCount === 0}
          data-tip={t('ribbonEraseAllTip')}
          onClick={onClearAll}
        >
          <span className="rb-big-icon">
            <IconEraser size={BIG} />
          </span>
          <span>{t('ribbonEraseAll')}</span>
        </button>
      </Group>
    </>
  )
}
