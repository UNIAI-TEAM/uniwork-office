import { TEXT_FX_PRESETS, textFxDecls } from '../editor/text-fx'
import { useI18n, type StringKey } from '../i18n/locale'
import { IconCaret } from './icons'
import { PaneIcon } from './pane-icons'
import { styleOf } from './TextEffectsDialog'
import type { TextPaneSection } from './TextFormatPane'

/** Word's items under the looks, each to its own part of the pane */
const PARTS: ReadonlyArray<{ section: TextPaneSection; label: StringKey }> = [
  { section: 'outline', label: 'ribbonTfxTextOutline' },
  { section: 'shadow', label: 'ribbonPbShadow' },
  { section: 'reflection', label: 'ribbonTfxReflection' },
  { section: 'glow', label: 'ribbonTfxGlow' },
]

/** Home > Text Effects: the ready-made looks, and the ways into the format pane */
export function RbTextEffects({
  open,
  disabled,
  onToggle,
  onPreset,
  onPane,
}: {
  open: boolean
  disabled: boolean
  onToggle: () => void
  /** the id of a ready-made look */
  onPreset: (id: string) => void
  onPane: (section?: TextPaneSection) => void
}) {
  const { t } = useI18n()
  return (
    <div className="rb-split-wrap">
      <button
        className="rb-icon"
        disabled={disabled}
        data-tip={t('ribbonTextEffects')}
        aria-label={t('ribbonTextEffects')}
        onClick={onToggle}
      >
        <PaneIcon name="paneTextEffects" size={18} />
        <span className="rb-caret-inline">
          <IconCaret />
        </span>
      </button>
      {open && (
        <div data-rb-panel="" className="spacing-menu text-fx-gallery">
          {TEXT_FX_PRESETS.map((item, index) => (
            <button
              key={item.id}
              className="text-fx-tile"
              data-preset={item.id}
              aria-label={`${t('ribbonColPresets')} ${index + 1}`}
              onClick={() => onPreset(item.id)}
            >
              {/* a document colour, not chrome */}
              <span style={{ ...styleOf(textFxDecls(item.fx)), color: `#${item.color}` }}>A</span>
            </button>
          ))}
          {PARTS.map(({ section, label }) => (
            <button
              key={section}
              className="text-fx-more"
              data-part={section}
              onClick={() => onPane(section)}
            >
              {t(label)}…
            </button>
          ))}
          <button className="text-fx-more all" onClick={() => onPane()}>
            <PaneIcon name="paneTextEffects" size={18} />
            {t('ribbonTextEffects')}…
          </button>
        </div>
      )}
    </div>
  )
}
