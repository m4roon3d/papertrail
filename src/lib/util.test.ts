import { describe, it, expect } from 'vitest'
import { parseRanges, fmtBytes, baseName } from './util'

describe('parseRanges', () => {
  it('parses ranges and singles', () => {
    expect(parseRanges('1-3, 5', 10)).toEqual([[0, 1, 2], [4]])
  })
  it('open end and reverse', () => {
    expect(parseRanges('8-', 10)).toEqual([[7, 8, 9]])
    expect(parseRanges('3-1', 10)).toEqual([[2, 1, 0]])
  })
  it('rejects out of range', () => {
    expect(() => parseRanges('12', 10)).toThrow(/10 pages/)
    expect(() => parseRanges('abc', 10)).toThrow()
  })
})
describe('fmt', () => {
  it('formats', () => {
    expect(fmtBytes(500)).toBe('500 B')
    expect(fmtBytes(2048)).toBe('2.0 KB')
    expect(fmtBytes(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(baseName('Tax.PDF')).toBe('Tax')
  })
})
