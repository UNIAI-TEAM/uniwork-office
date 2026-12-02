import { describe, expect, it, vi } from 'vitest'

import {
  fetchRemoteTable,
  parseDelimitedTable,
  parseHtmlTable,
  REMOTE_TABLE_TIMEOUT_MS,
} from '../src/main/remote-table'

vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '93.184.215.14', family: 4 }],
}))

const htmlResponse = (body: string, contentType = 'text/html') =>
  new Response(body, { status: 200, headers: { 'content-type': contentType } })

describe('parseHtmlTable', () => {
  it('reads a table with a header row', () => {
    const table = parseHtmlTable(`
      <html><body>
        <table>
          <tr><th>Currency</th><th>Rate</th></tr>
          <tr><td>EUR</td><td>1.09</td></tr>
          <tr><td>USD</td><td>1.00</td></tr>
        </table>
      </body></html>`)
    expect(table?.headers).toEqual(['Currency', 'Rate'])
    expect(table?.rows).toEqual([
      ['EUR', '1.09'],
      ['USD', '1.00'],
    ])
  })

  it('keeps cell text that carries markup', () => {
    const table = parseHtmlTable(`
      <table>
        <tr><th>Name</th></tr>
        <tr><td><b>Bold</b> and <i>italic</i></td></tr>
      </table>`)
    expect(table?.rows[0]?.[0]).toBe('Bold and italic')
  })

  it('takes the widest table when the page leads with a layout table', () => {
    const table = parseHtmlTable(`
      <table><tr><td></td></tr></table>
      <table>
        <tr><th>a</th><th>b</th></tr>
        <tr><td>1</td><td>2</td></tr>
        <tr><td>3</td><td>4</td></tr>
      </table>`)
    expect(table?.headers).toEqual(['a', 'b'])
    expect(table?.rows).toHaveLength(2)
  })

  it('returns null for a page without a table', () => {
    expect(parseHtmlTable('<html><body><p>hello</p></body></html>')).toBeNull()
  })
})

describe('delimited parsing', () => {
  it('reads quoted cells, escaped quotes and embedded commas', () => {
    expect(parseDelimitedTable('"Doe, John","says ""hi""",30', ',')?.headers).toEqual([
      'Doe, John',
      'says "hi"',
      '30',
    ])
  })

  it('picks the delimiter the file uses', () => {
    expect(parseDelimitedTable('a,b,c\n1,2,3')?.headers).toEqual(['a', 'b', 'c'])
    expect(parseDelimitedTable('a\tb\tc\n1\t2\t3')?.headers).toEqual(['a', 'b', 'c'])
    expect(parseDelimitedTable('a;b;c\n1;2;3')?.headers).toEqual(['a', 'b', 'c'])
  })

  it('ignores delimiters inside quotes when sniffing', () => {
    expect(parseDelimitedTable('"a,b";c\n"x;y";z')?.headers).toEqual(['a,b', 'c'])
  })

  it('treats the first row as the header', () => {
    const table = parseDelimitedTable('Currency,Rate\nEUR,1.09\nUSD,1.00')
    expect(table?.headers).toEqual(['Currency', 'Rate'])
    expect(table?.rows).toEqual([
      ['EUR', '1.09'],
      ['USD', '1.00'],
    ])
  })

  it('skips a byte order mark', () => {
    const table = parseDelimitedTable('﻿a,b\n1,2')
    expect(table?.headers).toEqual(['a', 'b'])
  })
})

describe('fetchRemoteTable', () => {
  it('fetches and reads an HTML table', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        htmlResponse('<table><tr><th>Currency</th></tr><tr><td>EUR</td></tr></table>'),
      )
    const table = await fetchRemoteTable('https://example.com/rates.html', { fetchImpl })
    expect(table?.headers).toEqual(['Currency'])
    expect(table?.rows).toEqual([['EUR']])
  })

  it('reads a CSV answer', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse('Currency,Rate\nEUR,1.09', 'text/csv'))
    const table = await fetchRemoteTable('https://example.com/rates.csv', { fetchImpl })
    expect(table?.rows).toEqual([['EUR', '1.09']])
    expect(table?.headers).toEqual(['Currency', 'Rate'])
  })

  it('bounds the fetch with a timeout so a trickling server cannot pin it', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    try {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(htmlResponse('<table><tr><th>Currency</th></tr></table>'))
      await fetchRemoteTable('https://example.com/rates.html', { fetchImpl })
      expect(timeout).toHaveBeenCalledWith(REMOTE_TABLE_TIMEOUT_MS)
      const init = fetchImpl.mock.calls[0]?.[1] as { signal?: AbortSignal } | undefined
      expect(init?.signal).toBeInstanceOf(AbortSignal)
    } finally {
      timeout.mockRestore()
    }
  })

  it('gives up on a refused address instead of retrying', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('nope', { status: 404 }))
    expect(await fetchRemoteTable('https://example.com/missing', { fetchImpl })).toBeNull()
  })

  it('gives up when the answer is not a table', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(htmlResponse('<p>hello</p>'))
    expect(await fetchRemoteTable('https://example.com/page', { fetchImpl })).toBeNull()
  })

  it('still reads a CSV answer that arrives as text/html', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(htmlResponse('Currency,Rate\nEUR,1.09', 'text/html'))
    const table = await fetchRemoteTable('https://example.com/rates.csv', { fetchImpl })
    expect(table?.headers).toEqual(['Currency', 'Rate'])
  })
})
