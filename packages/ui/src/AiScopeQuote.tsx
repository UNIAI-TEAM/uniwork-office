import React from 'react'

export interface AiScopeQuoteData {
  label: string
  text?: string
  /** sent with "Selection only" on: the request may carry nothing but that selection */
  only?: boolean
  /** with `only`, for the panel alone: which selection that was */
  keep?: string
}

/** the quote as the chat history keeps it: `keep` means nothing once the panel is closed */
export function storedScopeQuote(scope: AiScopeQuoteData): Omit<AiScopeQuoteData, 'keep'> {
  const stored = { ...scope }
  delete stored.keep
  return stored
}

/** Quote block on a user bubble: the document selection the message targeted */
export function AiScopeQuote({ scope }: { scope: AiScopeQuoteData }): React.JSX.Element {
  return (
    <div className="ai-msg-scope">
      <span className="ai-msg-scope-label">{scope.label}</span>
      {scope.text && (
        <div className="ai-msg-scope-text" dir="auto">
          {scope.text}
        </div>
      )}
    </div>
  )
}
