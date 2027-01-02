// Test helper for the AI panels: acknowledge the UniWork AI disclosure, the way a person does once
// before the first send. A panel under test has no cloud account (signed out), so this is the
// in-memory ack an empty account gets: it is never stored, and clearUniworkAcks() drops it.
import { act, createElement, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { setUniworkAiAvailable } from '@genoffice/ai-provider'
import { clearUniworkAcks, useUniworkDisclosureAck } from '@genoffice/ui'

export function ackUniworkDisclosureInFile(): void {
  function Ack(): null {
    const { acknowledge } = useUniworkDisclosureAck({ account: '', org: '' })
    useEffect(() => acknowledge(), [acknowledge])
    return null
  }
  const root = createRoot(document.createElement('div'))
  act(() => root.render(createElement(Ack)))
  act(() => root.unmount())
}

/**
 * UniWork AI on, the way a signed-in host with the capability reports it, and its disclosure
 * acknowledged. resetUniworkAi() undoes both.
 */
export function readyUniworkAi(): void {
  setUniworkAiAvailable(true)
  ackUniworkDisclosureInFile()
}

export function resetUniworkAi(): void {
  clearUniworkAcks()
  setUniworkAiAvailable(false)
}
