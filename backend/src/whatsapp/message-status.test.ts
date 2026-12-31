import { describe, expect, it } from 'vitest'
import type { WAMessage } from '@whiskeysockets/baileys'
import { applyStatus, mergeStatus, parseStatusPatch, stateOfReceipt, statusOfBaileys, statusOfMessage } from './message-status.js'

describe('applyStatus', () => {
  it('moves only upwards', () => {
    expect(applyStatus({}, { s: 'pending' })).toEqual({ status: 'pending' })
    expect(applyStatus({ status: 'pending' }, { s: 'sent' })).toEqual({ status: 'sent' })
    expect(applyStatus({ status: 'read' }, { s: 'delivered' })).toBeNull()
    expect(applyStatus({ status: 'read' }, { s: 'read' })).toBeNull()
    expect(applyStatus({ status: 'delivered' }, { s: 'played' })).toEqual({ status: 'played' })
    expect(applyStatus({ status: 'played' }, { s: 'read' })).toBeNull()
  })

  it('takes an error before delivery and lets a later better state replace it', () => {
    expect(applyStatus({ status: 'sent' }, { s: 'error', e: 'x' })).toEqual({ status: 'error', statusError: 'x' })
    expect(applyStatus({ status: 'error', statusError: 'x' }, { s: 'error', e: 'x' })).toBeNull()
    expect(applyStatus({ status: 'error', statusError: 'x' }, { s: 'sent' })).toEqual({ status: 'sent' })
    expect(applyStatus({ status: 'delivered' }, { s: 'error' })).toBeNull()
    expect(applyStatus({ status: 'read' }, { s: 'error' })).toBeNull()
  })

  it('merges two copies to the further state', () => {
    expect(mergeStatus({ status: 'sent' }, { status: 'read' })).toEqual({ status: 'read' })
    expect(mergeStatus({ status: 'read' }, { status: 'sent' })).toEqual({ status: 'read' })
    expect(mergeStatus({}, {})).toEqual({})
  })
})

describe('parseStatusPatch', () => {
  it('accepts a patch and rejects others', () => {
    expect(parseStatusPatch({ p: 'a', st: { s: 'read' } })).toEqual({ p: 'a', st: { s: 'read' } })
    expect(parseStatusPatch({ p: 'a', st: { s: 'error', e: 'x'.repeat(500) } })?.st.e).toHaveLength(120)
    expect(parseStatusPatch({ p: 'a', st: { s: 'nonsense' } })).toBeNull()
    expect(parseStatusPatch({ id: 'a' })).toBeNull()
  })
})

describe('reading Baileys data', () => {
  it('maps status numbers', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(statusOfBaileys)).toEqual(['error', 'pending', 'sent', 'delivered', 'read', 'played', undefined])
  })

  it('reads the state of an own message only when the status field is really there', () => {
    const own = { key: { fromMe: true, id: 'a' }, status: 4 } as unknown as WAMessage
    expect(statusOfMessage(own, false)).toEqual({ s: 'read' })
    expect(statusOfMessage({ key: { fromMe: false, id: 'a' }, status: 4 } as unknown as WAMessage, false)).toBeUndefined()
    // a decoded message without the field reads as 0 (ERROR) by prototype default: not an own property
    const proto = Object.create({ status: 0 }) as WAMessage
    proto.key = { fromMe: true, id: 'a' }
    expect(statusOfMessage(proto, true)).toBeUndefined()
  })

  it('trusts an error only from a live message and names the reason', () => {
    const failed = { key: { fromMe: true, id: 'a' }, status: 0, messageStubParameters: ['no route'] } as unknown as WAMessage
    expect(statusOfMessage(failed, false)).toBeUndefined()
    expect(statusOfMessage(failed, true)).toEqual({ s: 'error', e: 'no route' })
    expect(statusOfMessage({ key: { fromMe: true, id: 'a' }, status: 0 } as unknown as WAMessage, true)).toEqual({ s: 'error', e: 'not_delivered' })
  })

  it('reads a receipt of one recipient', () => {
    expect(stateOfReceipt({ receiptTimestamp: 1 })).toBe('delivered')
    expect(stateOfReceipt({ receiptTimestamp: 1, readTimestamp: 2 })).toBe('read')
    expect(stateOfReceipt({ playedTimestamp: 3 })).toBe('played')
    expect(stateOfReceipt({})).toBeNull()
  })
})

describe('applyStatus after an error', () => {
  it('keeps the error against a late pending, and lets a real step up replace it', () => {
    expect(applyStatus({ status: 'error', statusError: 'x' }, { s: 'pending' })).toBeNull()
    expect(applyStatus({ status: 'error', statusError: 'x' }, { s: 'sent' })).toEqual({ status: 'sent' })
  })
})
