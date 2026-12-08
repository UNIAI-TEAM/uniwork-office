/**
 * Two-sided printing by hand, between the passes: the fronts are out, so the
 * user is told how to turn the stack over (pictured the way the sheet turns),
 * may ask for the backs in reverse order, and resumes or stops.
 */
import { useI18n } from './i18n/locale'
import type { PrintJobApi } from './usePrintJob'
import { useModalDialog } from './modal-dialog'

/** A sheet with a curved arrow showing which way it turns over */
function TurnPicture({ sideways }: { sideways: boolean }) {
  return (
    <svg
      className="pdf-duplex-picture"
      width="200"
      height="110"
      viewBox="0 0 200 110"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      {sideways ? (
        <>
          {/* a page turning over its side edge, like a book page */}
          <rect x="22" y="22" width="70" height="66" rx="3" />
          <text x="57" y="61" textAnchor="middle" fontSize="20" stroke="none" fill="currentColor">
            1
          </text>
          <rect x="112" y="22" width="70" height="66" rx="3" strokeDasharray="4 3" />
          <text x="147" y="61" textAnchor="middle" fontSize="20" stroke="none" fill="currentColor">
            2
          </text>
          <path d="M72 16 C 92 2, 112 2, 132 16" />
          <path d="M126 10 L132 16 L124 18" />
        </>
      ) : (
        <>
          {/* a page turning over its top edge, like a calendar page */}
          <rect x="40" y="58" width="48" height="46" rx="3" />
          <text x="64" y="87" textAnchor="middle" fontSize="18" stroke="none" fill="currentColor">
            1
          </text>
          <rect x="112" y="58" width="48" height="46" rx="3" strokeDasharray="4 3" />
          <text x="136" y="87" textAnchor="middle" fontSize="18" stroke="none" fill="currentColor">
            2
          </text>
          <path d="M64 52 C 64 14, 136 14, 136 52" />
          <path d="M130 46 L136 52 L141 45" />
        </>
      )}
    </svg>
  )
}

export function ManualDuplexDialog({ print }: { print: PrintJobApi }) {
  const prompt = print.manualDuplexPrompt
  return prompt ? <Prompt print={print} edge={prompt.edge} /> : null
}

function Prompt({ print, edge }: { print: PrintJobApi; edge: 'short' | 'long' }) {
  const { t } = useI18n()
  const dialogRef = useModalDialog(print.cancelBackSides)
  // a booklet's landscape sheet turns over its short (side) edge; an ordinary
  // portrait page turns sideways over its long edge, up over its short one
  const sideways = print.printLayout.mode === 'booklet' ? edge === 'short' : edge === 'long'
  return (
    <div className="pdf-modal-mask">
      <div
        className="pdf-modal pdf-duplex-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('printManualTitle')}
        ref={dialogRef}
      >
        <div className="pdf-modal-title">{t('printManualTitle')}</div>
        <div className="pdf-modal-hint">{t('printManualDone')}</div>
        <TurnPicture sideways={sideways} />
        <ol className="pdf-duplex-steps">
          <li>{t('printManualStep1')}</li>
          <li>{t(sideways ? 'printManualStepBook' : 'printManualStepCalendar')}</li>
          <li>{t('printManualStep3')}</li>
        </ol>
        <label className="pdf-modal-check">
          <input
            type="checkbox"
            checked={print.backReverse}
            onChange={(e) => print.setBackReverse(e.target.checked)}
          />
          {t('printManualReverse')}
        </label>
        <div className="pdf-modal-actions">
          <button type="button" className="pdf-modal-btn" onClick={print.cancelBackSides}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className="pdf-modal-btn primary"
            autoFocus
            onClick={() => void print.printBackSides()}
          >
            {t('printManualContinue')}
          </button>
        </div>
      </div>
    </div>
  )
}
