jest.mock('../../../contexts/app-context', () => ({ useApp: jest.fn() }))

import { rangeOfIds } from './useConversationSelection'

describe('rangeOfIds', () => {
  const ids = ['a', 'b', 'c', 'd']

  it('covers both ends in list order, in either direction', () => {
    expect(rangeOfIds(ids, 'b', 'd')).toEqual(['b', 'c', 'd'])
    expect(rangeOfIds(ids, 'd', 'b')).toEqual(['b', 'c', 'd'])
  })

  it('is just the target when there is no usable starting point', () => {
    expect(rangeOfIds(ids, null, 'c')).toEqual(['c'])
    expect(rangeOfIds(ids, 'gone', 'c')).toEqual(['c'])
  })

  it('is empty when the target is no longer listed', () => {
    expect(rangeOfIds(ids, 'a', 'gone')).toEqual([])
  })
})
