// The Mind panel as ExcelShell mounts it: with the window's one notice handed in.
import { createElement, type ComponentProps } from 'react'
import { useUniworkNotice } from '@genoffice/ui'
import type { UniworkCloudStatusSnapshot } from '@genoffice/electron-utils/uniwork-cloud-status'
import { AiChatPanel } from '../../src/renderer/ai/AiChatPanel'

export function NoticedChatPanel(
  props: Omit<ComponentProps<typeof AiChatPanel>, 'notice'>,
): ReturnType<typeof createElement> {
  const notice = useUniworkNotice<UniworkCloudStatusSnapshot>(
    window.desktopApi,
    props.askUniBindingKey,
  )
  return createElement(AiChatPanel, { ...props, notice })
}
