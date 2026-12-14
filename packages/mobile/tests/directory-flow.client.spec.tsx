// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DirectoryFlow } from '../src/client/DirectoryFlow.tsx'
import { MOBILE_DIRECTORY_FLOW_SLOTS } from '../src/client/index.ts'
import { MobileDirectory, canBrowseDirectories, installMobileDirectoryPicker } from '../src/client/directory.ts'
import { MobileNavigation, type NavigationCapabilities } from '../src/client/navigation.ts'
import { en } from '../src/client/locales.ts'
import type { MobileDirectoryListing } from '../src/client/directory.ts'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(cleanup)
const t = (key: keyof typeof en) => en[key]
const level = (path = '/home/user'): MobileDirectoryListing => ({ path, home: '/home/user',
  crumbs: path.split('/').map((name, i, parts) => ({ name: name || '/', path: parts.slice(0, i + 1).join('/') || '/', hidden: false })), entries: [{ name: 'project', path: '/home/user/project', hidden: false }, { name: '.hidden', path: '/home/user/.hidden', hidden: true }], truncated: false })
const more = () => fireEvent.click(screen.getByRole('button', { name: en.directoryOptions }))
const enterPath = () => {
  more()
  fireEvent.click(screen.getByRole('button', { name: en.directoryManual }))
  return screen.getByRole('textbox', { name: en.hostPath })
}
function setup() {
  const navigation = new MobileNavigation()
  const picked = vi.fn(), cancel = vi.fn()
  const list = vi.fn(async (path: string | undefined, _signal: AbortSignal) => level(path))
  const directory = new MobileDirectory(list)
  return { directory, navigation, list, picked, cancel, props: { open: true, busy: false, preferSaved: true, onPicked: picked, onCancel: cancel, onError: vi.fn(), directory, navigation, t } }
}
describe('remote workspace directory flow', () => {
  it('browses and validates before passing a path to the official owner, never autofocusing a textbox', async () => {
    const { props, picked, list } = setup(); render(<DirectoryFlow {...props}/>)
    expect(document.activeElement?.tagName).not.toBe('INPUT')
    fireEvent.click(screen.getByRole('button', { name: 'Browse computer' }))
    await screen.findByRole('button', { name: 'project' })
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: '.hidden' })).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
    more()
    fireEvent.click(screen.getByRole('switch', { name: en.directoryHidden }))
    expect(screen.getByRole('button', { name: '.hidden' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'project' }))
    const current = await screen.findByText('project', { selector: '[aria-current]' })
    expect(current.getAttribute('title')).toBe('/home/user/project')
    expect(document.activeElement?.tagName).not.toBe('INPUT')
    fireEvent.click(screen.getByRole('button', { name: 'Use this directory' }))
    expect(picked).toHaveBeenCalledExactlyOnceWith('/home/user/project')
    const path = enterPath()
    expect(path).toBe(document.activeElement)
    fireEvent.change(path, { target: { value: '/missing' } })
    expect(screen.getByRole('button', { name: 'Use this directory' }).hasAttribute('disabled')).toBe(true)
    list.mockRejectedValueOnce(new Error('missing'))
    fireEvent.click(screen.getByRole('button', { name: 'Go', exact: true }))
    await screen.findByRole('alert')
    expect(screen.getByRole('button', { name: 'Use this directory' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(list).toHaveBeenLastCalledWith('/missing', expect.any(AbortSignal))
  })
  it('opens saved workspace paths and preserves adoption busy/cancel behavior', async () => {
    const { props, navigation, list, picked, cancel } = setup()
    const items = [{ path: '/home/user/project', title: 'Project' }]
    navigation.set({ workspaces: { list: { subscribe: () => () => {}, getSnapshot: () => ({ items }) } } } as unknown as NavigationCapabilities)
    const view = render(<DirectoryFlow {...props}/>)
    fireEvent.click(screen.getByRole('button', { name: /Project/ }))
    await waitFor(() => expect(list).toHaveBeenCalledWith('/home/user/project', expect.any(AbortSignal)))
    view.rerender(<DirectoryFlow {...props} busy/>)
    fireEvent.click(screen.getByRole('button', { name: 'Use this directory' })); expect(picked).not.toHaveBeenCalled()
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { bubbles: false, cancelable: true })); expect(cancel).not.toHaveBeenCalled()
    view.rerender(<DirectoryFlow {...props}/>)
    fireEvent.click(screen.getByRole('button', { name: en.directoryBack }))
    expect(screen.getByRole('button', { name: /Project/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(cancel).toHaveBeenCalledOnce()
  })
  it('filters the host workspace list by path without switching sessions or hiding the browse action', async () => {
    const { props, navigation, list, picked } = setup()
    const items = ['north', 'south'].map(folder => ({ path: `/home/user/${folder}/project`, title: 'Project' }))
    navigation.set({ workspaces: { list: { subscribe: () => () => {}, getSnapshot: () => ({ items }) } } } as unknown as NavigationCapabilities)
    render(<DirectoryFlow {...props}/>)
    const search = screen.getByRole('searchbox', { name: en.directoryWorkspaceSearch })
    expect(search.closest('[data-mobile-picker-chrome]')).toBeTruthy()
    fireEvent.change(search, { target: { value: 'missing' } })
    expect(screen.getByText(en.directoryNoMatch)).toBeTruthy()
    expect(screen.getByRole('button', { name: en.directoryComputer })).toBeTruthy()
    fireEvent.change(search, { target: { value: 'south' } })
    fireEvent.click(screen.getByRole('button', { name: /Project/ }))
    await screen.findByRole('button', { name: 'project' })
    expect(list).toHaveBeenCalledWith('/home/user/south/project', expect.any(AbortSignal))
    expect(picked).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: en.directorySelect }))
    expect(picked).toHaveBeenCalledWith('/home/user/south/project')
  })
  it('aborts old reads and ignores late results after a newer navigation or dismissal', async () => {
    const { props, list } = setup()
    const requests: { signal: AbortSignal; resolve: (value: MobileDirectoryListing) => void }[] = []
    list.mockImplementation((_path, signal) => new Promise(resolve => { requests.push({ signal, resolve }) }))
    const view = render(<DirectoryFlow {...props}/>)
    fireEvent.click(screen.getByRole('button', { name: 'Browse computer' }))
    fireEvent.change(enterPath(), { target: { value: '/home/user/new' } })
    fireEvent.click(screen.getByRole('button', { name: 'Go', exact: true }))
    expect(requests[0]!.signal.aborted).toBe(true)
    await act(async () => { requests[1]!.resolve(level('/home/user/new')); requests[0]!.resolve(level('/old')) })
    expect(screen.getByText('new', { selector: '[aria-current]' }).getAttribute('title')).toBe('/home/user/new')
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.directoryHome }))
    expect(list).toHaveBeenLastCalledWith('/home/user', expect.any(AbortSignal))
    view.rerender(<DirectoryFlow {...props} open={false}/>); expect(requests[2]!.signal.aborted).toBe(true)
  })

  it('keeps an unsubmitted path when the initial listing finishes', async () => {
    const { props, list } = setup()
    let resolve!: (listing: MobileDirectoryListing) => void
    list.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    render(<DirectoryFlow {...props}/>)
    fireEvent.click(screen.getByRole('button', { name: en.directoryComputer }))
    fireEvent.change(enterPath(), { target: { value: '/home/user/project' } })
    await act(async () => { resolve(level()) })
    expect(screen.getByRole('textbox', { name: en.hostPath })).toHaveProperty('value', '/home/user/project')
  })
})

it('keeps Windows network shares intact when navigating breadcrumbs', async () => {
  const { props, list } = setup()
  const share = '\\\\files\\work\\'
  const project = share + 'Project'
  list.mockResolvedValueOnce({ ...level(project), crumbs: [{ path: share, name: share, hidden: false }, { path: project, name: 'project', hidden: false }] })
  render(<DirectoryFlow {...props} preferSaved={false}/>)
  const parent = await screen.findByRole('button', { name: share })
  fireEvent.click(parent)
  expect(list).toHaveBeenLastCalledWith(share, expect.any(AbortSignal))
})

it('routes all mobile picks to one pending choice and restores desktop ownership on unload', async () => {
  const native = vi.fn(async () => '/desktop')
  const owner = Object.create({ pickDirectory: native }) as { pickDirectory(): Promise<string | null> }
  const directory = new MobileDirectory(vi.fn()); let active = true
  const restore = installMobileDirectoryPicker(owner, directory, () => active)
  const first = owner.pickDirectory(); expect(owner.pickDirectory()).toBe(first); expect(native).not.toHaveBeenCalled()
  directory.finish('/selected'); await expect(first).resolves.toBe('/selected')
  active = false; await expect(owner.pickDirectory()).resolves.toBe('/desktop')
  active = true; const cancelled = owner.pickDirectory(); restore(); await expect(cancelled).resolves.toBeNull()
  expect(Object.hasOwn(owner, 'pickDirectory')).toBe(false); expect(owner.pickDirectory).toBe(native)
})

it('starts adding a workspace with selectable folders, keeping path entry secondary', async () => {
  const { props, list } = setup()
  render(<DirectoryFlow {...props} preferSaved={false}/>)
  await screen.findByRole('button', { name: 'project' })
  expect(screen.getByRole('dialog', { name: en.directoryAdd })).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: en.directoryAdd }))
  expect(list).toHaveBeenCalledExactlyOnceWith(undefined, expect.any(AbortSignal))
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.getByRole('button', { name: en.directoryAddCurrent }).hasAttribute('disabled')).toBe(false)
})

it('covers the reusable Workspace picker as well as both original directory flows', () => {
  expect(MOBILE_DIRECTORY_FLOW_SLOTS).toEqual([
    'conversation.hero.workspace.directoryFlow',
    'sidebar.workspaces.directoryFlow',
    'workspace.picker.directoryFlow',
  ])
})

it('only takes over a host-advertised, usable browse backend', () => {
  const workspace = { listDirectory: vi.fn() }
  const page = (kind: string) => ({ __DSH_DIRECTORY_PICKER_BACKEND__: { kind } })
  expect(canBrowseDirectories(page('browse'), workspace)).toBe(true)
  for (const value of [page('native'), page('unknown'), {}]) expect(canBrowseDirectories(value, workspace)).toBe(false)
  expect(canBrowseDirectories(page('browse'), {} as typeof workspace)).toBe(false)
})
