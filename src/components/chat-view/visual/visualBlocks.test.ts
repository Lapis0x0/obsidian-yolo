import { splitVisualBlocks } from './visualBlocks'

describe('splitVisualBlocks', () => {
  it('leaves text without a visual block as one Markdown segment', () => {
    const text = 'Plain answer\n\n```js\nconst a = 1\n```'
    expect(splitVisualBlocks(text)).toEqual([
      { type: 'markdown', content: text },
    ])
  })

  it('splits a closed visual block out of the surrounding Markdown', () => {
    const text = [
      'Before',
      '',
      '```yolo-visual',
      '<div id="chart"></div>',
      '<script>draw()</script>',
      '```',
      '',
      'After',
    ].join('\n')

    expect(splitVisualBlocks(text)).toEqual([
      { type: 'markdown', content: 'Before\n' },
      {
        type: 'visual',
        source: '<div id="chart"></div>\n<script>draw()</script>',
        closed: true,
      },
      { type: 'markdown', content: '\nAfter' },
    ])
  })

  it('marks a visual block still waiting for its closing fence', () => {
    expect(splitVisualBlocks('Intro\n```yolo-visual\n<div>')).toEqual([
      { type: 'markdown', content: 'Intro' },
      { type: 'visual', source: '<div>', closed: false },
    ])
  })

  it('keeps a yolo-visual fence nested in a longer fence as code', () => {
    const text = [
      'Example syntax:',
      '````markdown',
      '```yolo-visual',
      '<div></div>',
      '```',
      '````',
    ].join('\n')

    expect(splitVisualBlocks(text)).toEqual([
      { type: 'markdown', content: text },
    ])
  })

  it('closes only on a fence of the same character and at least the same length', () => {
    const text = ['````yolo-visual', '<pre>```</pre>', '~~~', '````'].join('\n')

    expect(splitVisualBlocks(text)).toEqual([
      { type: 'visual', source: '<pre>```</pre>\n~~~', closed: true },
    ])
  })

  it('splits consecutive visual blocks', () => {
    const text = '```yolo-visual\nA\n```\n```yolo-visual\nB\n```'
    expect(splitVisualBlocks(text)).toEqual([
      { type: 'visual', source: 'A', closed: true },
      { type: 'visual', source: 'B', closed: true },
    ])
  })
})
