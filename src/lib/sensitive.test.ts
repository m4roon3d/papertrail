import { describe, expect, it } from 'vitest'
import { findHits, masked } from './sensitive'

const all = new Set(['id', 'card', 'email', 'phone'] as const)
describe('finding personal details', () => {
  it('finds Aadhaar and keeps the last four digits', () => {
    const t = 'Aadhaar: 2345 6789 0123'
    const [h] = findHits(t, all)
    expect(h.kind).toBe('id')
    expect(masked(t.slice(h.start, h.end), h.keep - h.start)).toBe('•••• •••• 0123')
  })
  it('finds PAN, email and phone', () => {
    const kinds = findHits('PAN ABCDE1234F, mail a.b@x.in, call +91 98450 12345', all).map(h => h.kind)
    expect(kinds).toEqual(['id', 'email', 'phone'])
  })
  it('only takes card numbers that pass the check digit', () => {
    expect(findHits('4111 1111 1111 1111', all)[0].kind).toBe('card')
    expect(findHits('4111 1111 1111 1112', all).filter(h => h.kind === 'card')).toHaveLength(0)
  })
  it('leaves dates and amounts alone', () => {
    expect(findHits('Paid ₹12,500 on 05/01/2027 for 12 months', all)).toHaveLength(0)
  })
  it('finds your own words in any case', () => {
    expect(findHits('Flat 4B, Indiranagar', new Set(['words'] as const), ['indiranagar'])).toHaveLength(1)
  })
})
