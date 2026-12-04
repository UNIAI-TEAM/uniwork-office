import { useState, type ReactNode } from 'react'
import { StepIcon } from './StepIcon'

interface WorkStep {
  summary: string
  name?: string
  output?: string
  running?: boolean
  isError?: boolean
}

interface WorkGroupProps<T extends WorkStep> {
  tools: readonly T[]
  label: (running: boolean, count: number) => string
  hasExtraDetail?: (tool: T) => boolean
  renderDetail?: (tool: T) => ReactNode
}

/** Rows keep their positions when a running tool is replaced with its result. */
export function AiWorkGroup<T extends WorkStep>({
  tools,
  label,
  hasExtraDetail,
  renderDetail,
}: WorkGroupProps<T>) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [userOpen, setUserOpen] = useState<boolean | null>(null)

  const toggle = (j: number) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(j)) next.delete(j)
      else next.add(j)
      return next
    })
  }

  const anyRunning = tools.some((tool) => tool.running)
  const open = userOpen ?? anyRunning

  return (
    <div className="ai-work-group">
      <button
        type="button"
        className={`ai-work-group-summary${anyRunning ? ' running' : ''}`}
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
      >
        {anyRunning && !open && <span className="ai-tool-chip-spinner" aria-hidden />}
        <span className="ai-work-group-label">{label(anyRunning, tools.length)}</span>
        <span className={`ai-tool-chip-caret${open ? ' open' : ''}`} aria-hidden>
          ›
        </span>
      </button>
      <div className={`ai-work-group-body${open ? ' open' : ''}`} inert={!open}>
        <div className="ai-work-group-body-inner">
          {tools.map((tool, j) => {
            const hasOutput = !tool.running && (!!tool.output || hasExtraDetail?.(tool))
            const isOpen = expanded.has(j)
            const stepStatus = tool.running ? 'running' : tool.isError ? 'error' : 'done'
            return (
              <div key={j} className="ai-step-row">
                <span className={`ai-step-icon ${stepStatus}`} aria-hidden>
                  <StepIcon status={stepStatus} />
                </span>
                <div className="ai-step-content">
                  {hasOutput ? (
                    <button
                      type="button"
                      className="ai-step-title clickable"
                      data-tip={tool.name}
                      aria-expanded={isOpen}
                      onClick={() => toggle(j)}
                    >
                      {tool.summary}
                    </button>
                  ) : (
                    <span className="ai-step-title" data-tip={tool.name}>
                      {tool.summary}
                    </span>
                  )}
                  {hasOutput && isOpen && (
                    <div className="ai-step-detail">
                      {renderDetail ? (
                        renderDetail(tool)
                      ) : (
                        <div className="ai-tool-output">
                          <div className="ai-tool-output-pre">{tool.output}</div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
