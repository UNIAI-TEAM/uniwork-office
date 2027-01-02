import type { ButtonHTMLAttributes, ReactNode } from 'react'
import './mind-ribbon.css'

export interface MindRibbonButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onClick' | 'disabled' | 'type' | 'aria-label' | 'aria-disabled' | 'className'
> {
  /** the accessible name, and the name line of the screen tip */
  readonly name: string
  /** the tip's name line where it says more than the name */
  readonly tip?: string | undefined
  /** why the button cannot run; the tip shows it under the name */
  readonly notice?: string | undefined
  readonly disabled?: boolean | undefined
  /** the words, for an app whose ribbon folds this group into a menu; hidden in the ribbon */
  readonly word?: ReactNode
  /** the app's own ribbon button classes: size, hover and open plate */
  readonly className: string
  readonly onPress: () => void
  /** the icon */
  readonly children: ReactNode
}

/**
 * One button of the Home ribbon's Mind group: the icon alone. A button that cannot run is
 * aria-disabled and not `disabled`, which would take away the hover and focus its name needs.
 */
export function MindRibbonButton({
  name,
  tip,
  notice,
  disabled,
  word,
  className,
  onPress,
  children,
  ...rest
}: MindRibbonButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      className={`${className} mind-ribbon-button`}
      data-tip={tip ?? name}
      data-tip-detail={notice}
      aria-label={name}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) onPress()
      }}
    >
      {children}
      {word === undefined ? null : <span className="mind-ribbon-word">{word}</span>}
    </button>
  )
}
