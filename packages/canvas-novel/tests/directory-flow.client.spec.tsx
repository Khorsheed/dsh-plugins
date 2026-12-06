// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { Context } from '@deepseek-ai/cordis'
import type { DirectoryFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createDirectoryFlow } from '../src/client/directory-flow.ts'

afterEach(cleanup)

describe('directory flow', () => {
  it('passes the framework Factory renderer to the host directory outlet', () => {
    const HostOutlet = (props: DirectoryFlowOwnerProps & PropsRenderFactories) => props.renderFactorySlot('directory.browser', props, { fallback: null })
    const onPicked = vi.fn()
    const onCancel = vi.fn()
    const onError = vi.fn()
    const renderFactorySlot: PropsRenderFactories['renderFactorySlot'] = vi.fn(() => null)
    const ctx = { slots: { entries: () => [{ component: HostOutlet }] } } as Context
    const Flow = createDirectoryFlow(ctx, renderFactorySlot)
    expect(Flow).toBeDefined()
    render(<Flow open busy={false} onPicked={onPicked} onCancel={onCancel} onError={onError} />)
    expect(renderFactorySlot).toHaveBeenCalledWith('directory.browser', expect.objectContaining({
      open: true, busy: false, onPicked, onCancel, onError, renderFactorySlot,
    }), { fallback: null })
  })

  it('degrades to no directory flow when the host has no picker entry', () => {
    const ctx = { slots: { entries: () => [] } } as Context
    expect(createDirectoryFlow(ctx, () => null)).toBeUndefined()
  })
})
