import {
  type MarqueeRow,
  hitMarqueeRows,
  marqueeScrollSpeed,
} from './marqueeSelection'

const row = (id: string, top: number): MarqueeRow => ({
  id,
  left: 100,
  right: 500,
  top,
  bottom: top + 40,
})
const rows = [row('a', 200), row('b', 240), row('c', 280)]

describe('hitMarqueeRows', () => {
  it('selects the rows the box touches, whichever way it is dragged', () => {
    const inside = { x: 300, y: 250 }
    const below = { x: 320, y: 300 }
    expect(hitMarqueeRows(rows, inside, below)).toEqual(['b', 'c'])
    expect(hitMarqueeRows(rows, below, inside)).toEqual(['b', 'c'])
  })

  it('reaches rows from anywhere outside the list', () => {
    expect(hitMarqueeRows(rows, { x: 20, y: 20 }, { x: 150, y: 210 })).toEqual([
      'a',
    ])
  })

  it('ignores rows beside the box', () => {
    expect(
      hitMarqueeRows(rows, { x: 600, y: 190 }, { x: 800, y: 400 }),
    ).toEqual([])
  })

  it('does not count touching an edge, or a box without height', () => {
    expect(
      hitMarqueeRows(rows, { x: 200, y: 180 }, { x: 300, y: 200 }),
    ).toEqual([])
    expect(
      hitMarqueeRows(rows, { x: 200, y: 220 }, { x: 400, y: 220 }),
    ).toEqual([])
  })
})

describe('marqueeScrollSpeed', () => {
  const bounds = { top: 200, bottom: 600 }

  it('scrolls towards the edge the pointer is dragged to', () => {
    expect(
      marqueeScrollSpeed({ ...bounds, startY: 400, pointerY: 590 }),
    ).toBeGreaterThan(0)
    expect(
      marqueeScrollSpeed({ ...bounds, startY: 400, pointerY: 210 }),
    ).toBeLessThan(0)
  })

  it('stays put in the middle', () => {
    expect(marqueeScrollSpeed({ ...bounds, startY: 300, pointerY: 400 })).toBe(
      0,
    )
  })

  it('does not scroll up just because the drag starts above the list', () => {
    expect(marqueeScrollSpeed({ ...bounds, startY: 100, pointerY: 150 })).toBe(
      0,
    )
  })
})
