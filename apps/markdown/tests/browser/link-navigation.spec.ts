import { expect, test } from '@playwright/test'
import { openSource } from './helpers'

for (const modifier of ['ctrlKey', 'metaKey'] as const) {
  test(`follows a Markdown hyperlink with ${modifier}`, async ({ page, context }) => {
    // on macOS Ctrl+click is the context menu
    test.skip(process.platform === 'darwin' && modifier === 'ctrlKey')
    const target = 'https://example.test/linked-page'
    await context.route(target, (route) => route.fulfill({ body: 'Linked page' }))
    await openSource(page, false, false, `[Read more](${target})\n`)
    const link = page.locator('.doc-editor').getByRole('link', { name: 'Read more' })

    await link.click()
    await expect(link).toBeVisible()
    expect(context.pages()).toHaveLength(1)

    // a real press: the editor follows from mousedown and mouseup, not from a click event
    const [popup] = await Promise.all([
      context.waitForEvent('page', { timeout: 3500 }),
      link.click({ modifiers: [modifier === 'ctrlKey' ? 'Control' : 'Meta'] }),
    ])
    await expect(popup).toHaveURL(target)
    expect(await popup.evaluate(() => window.opener)).toBeNull()
    await expect(link).toBeVisible()
  })
}
