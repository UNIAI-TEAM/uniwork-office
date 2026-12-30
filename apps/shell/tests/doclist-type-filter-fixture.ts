import { act } from 'react'

/**
 * UNI-3045: the Documents types are chips on the filter row (as the web's), and the formats with no
 * chip of their own sit under Bộ lọc. These helpers drive them the way a person does.
 */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

export const typeChip = (host: ParentNode, key: string): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>(`.dh-filter-bar .dh-chip[data-type="${key}"]`)

/** the types that are picked, in the order the row and Bộ lọc list them */
export const pickedTypes = (host: ParentNode): string[] =>
  Array.from(host.querySelectorAll('.dh-filter-bar .dh-chip[aria-pressed="true"]'))
    .map((el) => el.getAttribute('data-type') ?? '')
    .filter((type) => type !== 'all')

const press = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    el.click()
  })
  await settle()
}

/** open Bộ lọc (Người sửa, Cập nhật, the screen's own filters, the other formats) if it is closed */
export async function openMore(host: ParentNode): Promise<void> {
  if (host.querySelector('.dh-filter-pop')) return
  const trigger = host.querySelector<HTMLElement>('.dh-filter-bar [data-filter="more"]')
  if (!trigger) throw new Error('no Bộ lọc button')
  await press(trigger)
}

/** press one type chip (opens Bộ lọc first for a format that lives there); `all` clears */
export async function pickType(host: ParentNode, key: string): Promise<void> {
  if (!typeChip(host, key)) await openMore(host)
  const chip = typeChip(host, key)
  if (!chip) throw new Error(`no type chip "${key}"`)
  await press(chip)
}
