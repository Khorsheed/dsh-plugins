// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { MobilePresetNames } from '../src/client/presetNames.ts'

it('localizes built-in presets with the active web locale and preserves declared custom names', () => {
  let english = false
  const names = new MobilePresetNames(key => key === 'presetStandardName' ? english ? 'Standard mode' : '标准模式' : key)
  const listener = vi.fn(); names.subscribe(listener)
  names.setRows([{ id: 'standard' }, { id: 'dsh-dev', name: '开发模式' }])
  expect(names.getSnapshot()).toEqual({ standard: '标准模式', 'dsh-dev': '开发模式' })
  expect(listener).toHaveBeenCalledOnce()
  english = true
  names.refresh()
  expect(names.getSnapshot()).toEqual({ standard: 'Standard mode', 'dsh-dev': '开发模式' })
  expect(listener).toHaveBeenCalledTimes(2)
  names.refresh()
  expect(listener).toHaveBeenCalledTimes(2)
})
