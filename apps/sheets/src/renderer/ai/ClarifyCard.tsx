import { ClarifyCard as SharedClarifyCard } from '@genoffice/ui'
import type { ComponentProps } from 'react'
import { useI18n } from '../i18n/locale'

export function ClarifyCard(props: Omit<ComponentProps<typeof SharedClarifyCard>, 't'>) {
  const { t } = useI18n()
  return <SharedClarifyCard {...props} t={t} />
}
