import { describe, expect, it } from 'vitest'
import { firstOwnFrame, fingerprint, isExtensionOnlyStack, normalizeMessage } from './fingerprint'

const chromeStack = `Error: x
    at foo (https://h/assets/index-AbCd1234.js:1:2345)
    at bar (https://h/assets/vendor-ZyXw9876.js:5:6)`

describe('normalizeMessage', () => {
  it('equalises numbers, uuids and hex ids', () => {
    expect(normalizeMessage('item 12 of 40')).toBe(normalizeMessage('item 7 of 9'))
    expect(normalizeMessage('id 123e4567-e89b-12d3-a456-426614174000')).toBe(
      normalizeMessage('id 223e4567-e89b-12d3-a456-426614174999'),
    )
  })
})

describe('firstOwnFrame', () => {
  it('returns the file without build hash', () => {
    expect(firstOwnFrame(chromeStack)).toBe('index.js')
  })
  it('reads Firefox frames and skips node_modules and extensions', () => {
    const stack = 'a@moz-extension://x/c.js:1:1\nb@https://h/node_modules/lib.js:2:2\nc@https://h/assets/app-12345678.js:3:3'
    expect(firstOwnFrame(stack)).toBe('app.js')
  })
  it('is empty without stack', () => {
    expect(firstOwnFrame(undefined)).toBe('')
  })
})

describe('fingerprint', () => {
  it('is equal for the same error with other numbers', () => {
    expect(fingerprint('error', 'bad index 3', chromeStack)).toBe(fingerprint('error', 'bad index 99', chromeStack))
  })
  it('differs for other messages or kinds', () => {
    expect(fingerprint('error', 'a', chromeStack)).not.toBe(fingerprint('error', 'b', chromeStack))
    expect(fingerprint('error', 'a', undefined)).not.toBe(fingerprint('warn', 'a', undefined))
  })
  it('has 12 hex characters', () => {
    expect(fingerprint('error', 'a', undefined)).toMatch(/^[0-9a-f]{12}$/)
  })
})

describe('isExtensionOnlyStack', () => {
  it('detects stacks that only contain extension frames', () => {
    expect(isExtensionOnlyStack('at f (chrome-extension://abc/x.js:1:1)')).toBe(true)
    expect(isExtensionOnlyStack('at f (chrome-extension://abc/x.js:1:1)\nat g (https://h/a.js:1:1)')).toBe(false)
    expect(isExtensionOnlyStack('no frames')).toBe(false)
  })
})
