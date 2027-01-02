// The keys under Mind's box give up their names when the row overflows (fit-row.ts). Layout only, so
// it needs Chromium and no built module: the row is drawn from the two stylesheets.
import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = ['mind-box/mind-box.css', 'mind-document/mind-document.css']
  .map((file) => readFileSync(resolve(__dirname, '../../packages/ui/src', file), 'utf8'))
  .join('\n')

test('the turning ring of Stop adds nothing to the width of the row', async ({ page }) => {
  await page.setContent(`<style>${css}</style>
    <div class="mind-doc" style="width: 340px"><div class="mind-box">
      <div class="mind-box-row" data-fit="words">
        <div class="mind-box-start"><button class="mind-icon-btn">+</button></div>
        <div class="mind-box-end"><button class="mind-send is-stop">■</button></div>
      </div>
    </div></div>`)

  // every angle of one turn: a square turned half way is at its widest
  for (let at = 0; at < 1200; at += 50) {
    const over = await page.evaluate((time) => {
      for (const ring of document.getAnimations()) {
        ring.pause()
        ring.currentTime = time
      }
      const row = document.querySelector('.mind-box-row')!
      return { rings: document.getAnimations().length, past: row.scrollWidth - row.clientWidth }
    }, at)
    expect(over, `at ${at} ms`).toEqual({ rings: 1, past: 0 })
  }
})
