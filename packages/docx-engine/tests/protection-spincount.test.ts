import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SPIN_COUNT,
  MAX_SPIN_COUNT,
  hashProtectionPassword,
  resolveSpinCount,
  verifyProtectionPassword,
} from '../src/protection'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('resolveSpinCount', () => {
  it('returns the default for missing values', () => {
    expect(resolveSpinCount(undefined)).toBe(DEFAULT_SPIN_COUNT)
    expect(resolveSpinCount(null)).toBe(DEFAULT_SPIN_COUNT)
    expect(resolveSpinCount('')).toBe(DEFAULT_SPIN_COUNT)
    expect(DEFAULT_SPIN_COUNT).toBe(100000)
  })

  it('accepts valid custom counts', () => {
    expect(resolveSpinCount(0)).toBe(0)
    expect(resolveSpinCount(1000)).toBe(1000)
    expect(resolveSpinCount('50000')).toBe(50000)
    expect(resolveSpinCount(MAX_SPIN_COUNT)).toBe(MAX_SPIN_COUNT)
  })

  it('clamps huge counts to the maximum', () => {
    expect(MAX_SPIN_COUNT).toBe(1000000)
    expect(resolveSpinCount(10_000_000)).toBe(MAX_SPIN_COUNT)
    expect(resolveSpinCount(99_999_999)).toBe(MAX_SPIN_COUNT)
  })

  it('rejects negative, non-integer, and non-numeric values', () => {
    expect(() => resolveSpinCount(-1)).toThrow(/spinCount/)
    expect(() => resolveSpinCount(-100000)).toThrow(/spinCount/)
    expect(() => resolveSpinCount(1.5)).toThrow(/spinCount/)
    expect(() => resolveSpinCount(NaN)).toThrow(/spinCount/)
    expect(() => resolveSpinCount(Infinity)).toThrow(/spinCount/)
    expect(() => resolveSpinCount('abc')).toThrow(/spinCount/)
    expect(() => resolveSpinCount({})).toThrow(/spinCount/)
  })
})

describe('verifyProtectionPassword DoS guard', () => {
  const salt = 'AAAAAAAAAAAAAAAAAAAAAA=='

  it('fails closed on absurd spinCount without hashing or throwing', async () => {
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest')
    await expect(
      verifyProtectionPassword('pw', {
        hash: 'eA==',
        salt,
        spinCount: 99_999_999,
        algorithmSid: 14,
      }),
    ).resolves.toBe(false)
    expect(digest).not.toHaveBeenCalled()
  })

  it('rejects negative and non-integer spinCount without calling Subtle.digest', async () => {
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest')
    await expect(
      verifyProtectionPassword('pw', { hash: 'eA==', salt, spinCount: -5, algorithmSid: 14 }),
    ).rejects.toThrow(/spinCount/)
    await expect(
      verifyProtectionPassword('pw', { hash: 'eA==', salt, spinCount: 1.5, algorithmSid: 14 }),
    ).rejects.toThrow(/spinCount/)
    await expect(
      verifyProtectionPassword('pw', { hash: 'eA==', salt, spinCount: NaN, algorithmSid: 14 }),
    ).rejects.toThrow(/spinCount/)
    expect(digest).not.toHaveBeenCalled()
  })

  it('returns false on missing salt instead of hashing or throwing', async () => {
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest')
    await expect(
      verifyProtectionPassword('pw', { hash: 'eA==', spinCount: 1000, algorithmSid: 14 }),
    ).resolves.toBe(false)
    expect(digest).not.toHaveBeenCalled()
  })

  it('fails closed on a malformed Base64 salt without hashing', async () => {
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest')
    await expect(
      verifyProtectionPassword('pw', { hash: 'eA==', salt: '%', spinCount: 0, algorithmSid: 14 }),
    ).resolves.toBe(false)
    expect(digest).not.toHaveBeenCalled()
  })

  it('still verifies a password hashed with a small spinCount', async () => {
    const creds = await hashProtectionPassword('correct', 1000)
    expect(creds.spinCount).toBe(1000)
    await expect(verifyProtectionPassword('correct', { ...creds, algorithmSid: 14 })).resolves.toBe(
      true,
    )
    await expect(verifyProtectionPassword('wrong', { ...creds, algorithmSid: 14 })).resolves.toBe(
      false,
    )
  })
})

it('verifies independently salted documents concurrently across the first counter carry', async () => {
  // Python hashlib reference: SHA-512(salt || UTF-16LE), then 257 SHA-512(hash || LE32(i)).
  const saved = [
    {
      salt: 'BAQEBAQEBAQEBAQEBAQEBA==',
      hash: 'aXEqDtI8kFG9lCba3j8bA0rwdniUIak29x9jDlJCAbUKwiysxNSz/i0G3D+7RXDbFt4JuAm8D8CX4PBmTC7KSg==',
    },
    {
      salt: 'BwcHBwcHBwcHBwcHBwcHBw==',
      hash: 'GoEE7AFCy0hEtXRK7a1myeyDtHwM9Yy+XatAtbNOGOoR04AZhxzbbkGq+Dhcqjv/rNUsBZ6RWwA+B0T3dHz7ng==',
    },
  ]
  const verified = await Promise.all(
    saved.map((credential) =>
      verifyProtectionPassword('Local sample Ω🔐', {
        ...credential,
        spinCount: 257,
        algorithmSid: 14,
      }),
    ),
  )
  expect(verified).toEqual([true, true])
})

it('keeps all digest rounds on a host-supplied WebCrypto provider', async () => {
  const creds = await hashProtectionPassword('local fixture', 2)
  const subtle = globalThis.crypto.subtle
  const digest = vi.fn(subtle.digest.bind(subtle))
  vi.stubGlobal('crypto', { subtle: { digest } })
  try {
    await expect(verifyProtectionPassword('local fixture', creds)).resolves.toBe(true)
    expect(digest).toHaveBeenCalledTimes(3)
  } finally {
    vi.unstubAllGlobals()
  }
})
