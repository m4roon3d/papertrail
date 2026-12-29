import { describe, expect, it } from 'vitest'
import { search, suggestName, summarize } from './smart'
import { compareWords } from './compare'

const pages = ['RENTAL AGREEMENT\nThis agreement is made on 5 January 2027 between the owner and the tenant.\nThe monthly rent is Rs 25,000, payable on or before the 5th of each month.\nThe security deposit is refundable at the end of the term.']
describe('summary and questions', () => {
  it('names a file from its title and date', () => expect(suggestName(pages)).toBe('Rental Agreement 2027-01-05'))
  it('finds the passage that answers a question', () => expect(search(pages, 'when is rent due')[0].text).toMatch(/5th of each month/))
  it('keeps short documents whole', () => expect(summarize(pages).length).toBe(3))
})
describe('compare', () => {
  const page = (t: string) => ({ W: 600, H: 800, words: t.split(' ').map((w, i) => ({ t: w, r: [i * 10, 0, i * 10 + 8, 10] as [number, number, number, number] })) })
  it('pairs a removal with its replacement', () => {
    const r = compareWords([page('rent is 25,000 a month')], [page('rent is 27,500 a month')])
    expect(r.changes).toEqual([{ kind: 'changed', before: '25,000', after: '27,500', pageA: 0, pageB: 0 }])
  })
  it('treats curly and straight quotes the same', () => expect(compareWords([page('owner’s consent')], [page("owner's consent")]).same).toBe(true))
})
