jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useCallback: <T>(callback: T) => callback,
  useEffect: () => undefined,
  useRef: <T>(initialValue: T) => ({ current: initialValue }),
}))

import type { PointerEvent } from 'react'

import { useLongPress } from './useLongPress'

const element = {
  ownerDocument: {
    defaultView: {
      setTimeout: (callback: () => void, ms: number) =>
        setTimeout(callback, ms),
      clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    },
  },
} as unknown as HTMLElement

const pointer = (x = 0, y = 0) =>
  ({
    isPrimary: true,
    button: 0,
    clientX: x,
    clientY: y,
    currentTarget: element,
    target: null,
    preventDefault: jest.fn(),
  }) as unknown as PointerEvent<HTMLElement>

describe('useLongPress', () => {
  const originalElement = (global as { Element?: unknown }).Element
  beforeAll(() => {
    ;(global as { Element?: unknown }).Element = class {}
  })
  afterAll(() => {
    ;(global as { Element?: unknown }).Element = originalElement
  })
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const setup = () => {
    const onLongPress = jest.fn()
    const onTap = jest.fn()
    const press = useLongPress({ enabled: true, onLongPress, onTap })
    if (!press.handlers) throw new Error('expected handlers')
    return { ...press, handlers: press.handlers, onLongPress, onTap }
  }

  it('fires after holding still and swallows the click that follows once', () => {
    const { handlers, consumeClick, onLongPress, onTap } = setup()
    handlers.onPointerDown(pointer())
    jest.advanceTimersByTime(420)
    expect(onLongPress).toHaveBeenCalledWith(element)
    handlers.onPointerUp()
    expect(onTap).not.toHaveBeenCalled()
    expect(consumeClick()).toBe(true)
    expect(consumeClick()).toBe(false)
  })

  it('treats a quick release as a tap', () => {
    const { handlers, consumeClick, onLongPress, onTap } = setup()
    handlers.onPointerDown(pointer())
    jest.advanceTimersByTime(200)
    handlers.onPointerUp()
    jest.advanceTimersByTime(1000)
    expect(onTap).toHaveBeenCalledTimes(1)
    expect(onLongPress).not.toHaveBeenCalled()
    expect(consumeClick()).toBe(false)
  })

  it('cancels when the finger moves, so scrolling never opens the menu', () => {
    const { handlers, onLongPress, onTap } = setup()
    handlers.onPointerDown(pointer())
    handlers.onPointerMove(pointer(0, 9))
    jest.advanceTimersByTime(1000)
    handlers.onPointerUp()
    expect(onLongPress).not.toHaveBeenCalled()
    expect(onTap).not.toHaveBeenCalled()
  })

  it('attaches nothing when disabled', () => {
    expect(
      useLongPress({ enabled: false, onLongPress: jest.fn() }).handlers,
    ).toBeUndefined()
  })
})
