import { useCallback, useRef, useState } from 'react'

const SHOWN_MS = 5000

/** A line a panel shows for a moment. A newer one has its own time; `null` takes it away. */
export function useTimedNotice(): [string | null, (text: string | null) => void] {
  const [text, setText] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const show = useCallback((next: string | null) => {
    clearTimeout(timer.current)
    setText(next)
    if (next !== null) timer.current = setTimeout(() => setText(null), SHOWN_MS)
  }, [])
  return [text, show]
}
