// @vitest-environment jsdom
/** FilePreviewTab: the right-Sidebar page body — the session's touched files
 * as a full-height list navigating IN-TAB to a detail view. List fetch rides
 * the injected Remote face; a row click selects the file and the detail view
 * (breadcrumb header + copy/folder/IDE actions + 内容/改动记录 toggle over the
 * restored preview stack) replaces the list; the back button returns.
 * Outside-workspace files open the same detail view (the Remote read resolves
 * absolute paths). Navigation params select on arrival. */

import { useEffect, useReducer, useRef, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { FilePreviewEntry, FilePreviewList, FilePreviewRead } from '@khorsheed/dsh-file-preview/types'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { SidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { FilePreviewTab } from '../src/client/FilePreviewTab.tsx'
import { createFilePreviewStore } from '../src/client/file-preview-store.ts'
import type { FilePreviewTabProps } from '../src/client/contract.ts'
import type { DocumentPreviewDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'

/** A useOpenInApps stand-in over a fixed probe answer. */
const useOpenInAppsFake = (apps: readonly string[] | null) =>
  <T,>(selector: (value: readonly string[] | null) => T): T => selector(apps)

function entry(path: string, seq: number, diffs: FilePreviewEntry['diffs'] = []): FilePreviewEntry {
  return { path, op: 'write', seq, turn: 1, step: 1, diffs }
}

const LIST: FilePreviewList = {
  entries: [
    entry('docs/guide.md', 1),
    entry('src/agent.ts', 2, [
      { seq: 2, turn: 1, step: 1, oldText: null, newText: 'first' },
      { seq: 3, turn: 1, step: 2, oldText: 'first', newText: 'second' },
    ]),
  ],
  asOfSeq: 3,
  truncated: false,
}

const READ: FilePreviewRead = { path: 'src/agent.ts', kind: 'text', content: 'const a = 1', truncated: false }

interface HarnessOptions {
  readonly listFiles?: FilePreviewTabProps['listFiles']
  readonly readFile?: FilePreviewTabProps['readFile']
  readonly readFullFile?: FilePreviewTabProps['readFullFile']
  readonly writeFile?: FilePreviewTabProps['writeFile']
  readonly navigation?: {
    readonly params?: { readonly path?: string; readonly line?: number } | undefined
    readonly revision: number
    /** The opened address; defaults to the page address. */
    readonly address?: string
  }
  readonly cwd?: string | undefined
  /** Probed open-in-app catalog ids; null while the probe is unanswered. */
  readonly apps?: readonly string[] | null
  readonly previews?: readonly DocumentPreviewDefinition[]
  readonly openResource?: (address: string, options: unknown) => void
  readonly copyPath?: FilePreviewTabProps['copyPath']
  readonly revealFolder?: FilePreviewTabProps['revealFolder']
  readonly openInIde?: FilePreviewTabProps['openInIde']
}

/** Render the body over a real store instance, re-rendering on store commits. */
function renderTab(opts: HarnessOptions = {}) {
  const navigation = opts.navigation ?? { params: undefined, revision: 0 }
  const cwd = 'cwd' in opts ? opts.cwd : '/work'
  const listFiles = opts.listFiles ?? vi.fn(async () => ({ ok: true as const, value: LIST }))
  const readFile = opts.readFile ?? vi.fn(async () => ({ ok: true as const, value: READ }))
  const readFullFile = opts.readFullFile ?? vi.fn(async () => ({ ok: true as const, value: READ }))
  const writeFile = opts.writeFile ?? vi.fn(async () => ({ ok: true as const, value: { ok: true as const } }))
  const apps = 'apps' in opts ? (opts.apps ?? null) : ['finder', 'cursor']
  const copyPath = opts.copyPath ?? vi.fn(async () => true)
  const revealFolder = opts.revealFolder ?? vi.fn()
  const openInIde = opts.openInIde ?? vi.fn()
  const useSessionsFake = (selector: (state: { byId: Record<string, { cwd: string | undefined }> }) => unknown) =>
    selector({ byId: { s1: { cwd } }, projectionsBySession: {} })
  // Stable per mount, as the slot runtime guarantees: a fresh signal per call
  // would re-arm the fetch effect on every render.
  const signal = new AbortController().signal
  const tabActions = { openResource: opts.openResource ?? vi.fn(), openTab: vi.fn(), close: vi.fn() }
  const useTabInfo = (): SidebarRightTabInfo => ({
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'p1' as SidebarRightTabInfo['panel']['id'] },
    tab: {
      id: 'tab1' as SidebarRightTabInfo['tab']['id'],
      kind: 'file-preview',
      contentId: 'sidebar://file-preview',
      title: 'Produced',
      visible: true,
      navigation: {
        address: navigation.address ?? 'sidebar://file-preview',
        params: navigation.params,
        revision: navigation.revision,
      },
      signal,
      actions: tabActions,
    },
  })
  function Harness(): ReactNode {
    const instanceRef = useRef<ReturnType<ReturnType<typeof createFilePreviewStore>['create']>>(null)
    if (instanceRef.current === null) instanceRef.current = createFilePreviewStore().create()
    const instance = instanceRef.current
    const [, force] = useReducer((x: number) => x + 1, 0)
    useEffect(() => instance.subscribe(force), [instance])
    const props = {
      useTabInfo,
      sessionId: 's1' as SessionId,
      useSessions: useSessionsFake,
      useStore: <T,>(selector: (state: never) => T): T => selector(instance.getSnapshot() as never),
      actions: instance.actions,
      listFiles,
      readFile,
      readFullFile,
      writeFile,
      copyPath,
      revealFolder,
      openInIde,
      loadOpenInApps: vi.fn(),
      openSourceLine: tabActions.openResource,
      useOpenInApps: useOpenInAppsFake(apps),
      useDocumentPreviews: <T,>(selector: (value: readonly DocumentPreviewDefinition[]) => T): T => selector(opts.previews ?? []),
      t: (key: string) => key,
    } as unknown as FilePreviewTabProps
    return <FilePreviewTab {...props} />
  }
  return { listFiles, readFile, copyPath, revealFolder, openInIde, tabActions, ...render(<Harness />) }
}

afterEach(cleanup)

describe('FilePreviewTab source-line navigation', () => {
  const text: DocumentPreviewDefinition = {
    id: 'text', extensions: [], loading: 'text-pages', sourceLines: true, title: () => 'Text',
  }
  const code: DocumentPreviewDefinition = {
    id: 'code', extensions: ['ts'], loading: 'text-pages', sourceLines: true, priority: 'builtin', title: () => 'Code',
  }
  const markdown: DocumentPreviewDefinition = {
    id: 'markdown', extensions: ['md'], loading: 'text-pages', title: () => 'Markdown',
  }

  it('uses the official source-line renderer for an eligible workspace file', async () => {
    const address = 'dsh-resource://file/session/s1/src/agent.ts'
    const { tabActions, readFile, container } = renderTab({
      navigation: { address, params: { line: 12 }, revision: 1 },
      previews: [text, code, markdown],
    })
    await act(async () => {})
    expect(tabActions.openResource).toHaveBeenCalledWith(address, 12)
    expect(tabActions.close).toHaveBeenCalledTimes(1)
    expect(readFile).not.toHaveBeenCalled()
    expect(container.firstChild).toBeNull()
  })

  it('keeps the full detail view when the selected renderer has no source lines', async () => {
    const address = 'dsh-resource://file/session/s1/docs/guide.md'
    const { tabActions, readFile } = renderTab({
      navigation: { address, params: { line: 12 }, revision: 1 },
      previews: [text, code, markdown],
    })
    await act(async () => {})
    expect(tabActions.openResource).not.toHaveBeenCalled()
    expect(readFile).toHaveBeenCalledWith('s1', 'docs/guide.md')
  })

  it('does not send an outside-workspace path to the official reader', async () => {
    const address = fileAddressFor('s1', '/work', '/home/user/outside.ts')
    const { tabActions, readFile } = renderTab({
      navigation: { address, params: { line: 2 }, revision: 1 },
      previews: [text, code],
    })
    await act(async () => {})
    expect(tabActions.openResource).not.toHaveBeenCalled()
    expect(readFile).toHaveBeenCalledWith('s1', '/home/user/outside.ts')
  })

  it('resolves parent-relative paths before checking the workspace boundary', async () => {
    const { tabActions, readFile } = renderTab({
      navigation: { address: 'dsh-resource://file/session/s1/../outside.ts', params: { line: 2 }, revision: 1 },
      previews: [text, code],
    })
    await act(async () => {})
    expect(tabActions.openResource).not.toHaveBeenCalled()
    expect(readFile).toHaveBeenCalled()
  })

  it('falls back to the detail view when the official handover is refused', async () => {
    const address = 'dsh-resource://file/session/s1/src/agent.ts'
    const { tabActions, readFile } = renderTab({
      navigation: { address, params: { line: 12 }, revision: 1 },
      previews: [text, code],
      openResource: vi.fn(() => { throw new Error('No official preview') }),
    })
    await act(async () => {})
    expect(tabActions.close).not.toHaveBeenCalled()
    expect(readFile).toHaveBeenCalledWith('s1', 'src/agent.ts')
  })
})

describe('FilePreviewTab', () => {
  it('fetches the list on mount and shows the products latest-first', async () => {
    const { listFiles } = renderTab()
    await act(async () => {})
    expect(listFiles).toHaveBeenCalledWith('s1')
    const rows = screen.getAllByRole('button').map(b => b.textContent ?? '')
    const agent = rows.findIndex(text => text.includes('agent.ts'))
    const guide = rows.findIndex(text => text.includes('guide.md'))
    expect(agent).toBeGreaterThanOrEqual(0)
    expect(agent).toBeLessThan(guide)
  })

  it('shows the empty line when the session wrote nothing', async () => {
    renderTab({ listFiles: vi.fn(async () => ({ ok: true as const, value: { entries: [], asOfSeq: 0, truncated: false } })) })
    await act(async () => {})
    expect(screen.getByText('list.empty')).toBeTruthy()
  })

  it('a row click navigates in-tab to the detail view (never the official tab)', async () => {
    const { readFile, tabActions } = renderTab()
    await act(async () => {})
    fireEvent.click(screen.getByText('agent.ts'))
    // No openResource: the detail view opens inside our tab.
    expect(tabActions.openResource).not.toHaveBeenCalled()
    // The shared pane's header: back control, the file name as the title, and
    // the host-resolved absolute spelling on the path row.
    expect(screen.getByLabelText('detail.back')).toBeTruthy()
    expect(screen.getByText('agent.ts')).toBeTruthy()
    expect(screen.getByTitle('/work/src/agent.ts')).toBeTruthy()
    await act(async () => {})
    // The content tab fetched the current content through the Remote
    // (CodeBlock splits tokens, so match the rendered text as a whole).
    expect(readFile).toHaveBeenCalledWith('s1', 'src/agent.ts')
    expect(document.body.textContent).toContain('const a = 1')
  })

  it('detail view toggles into the change history and back', async () => {
    renderTab()
    await act(async () => {})
    fireEvent.click(screen.getByText('agent.ts'))
    await act(async () => {})
    fireEvent.click(screen.getByRole('tab', { name: 'detail.diff' }))
    expect(screen.getByText(/history\.step\.count/)).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'detail.content' }))
    expect(document.body.textContent).toContain('const a = 1')
  })

  it('the 改动记录 tab appears only when the fold recorded diffs', async () => {
    renderTab()
    await act(async () => {})
    // guide.md has no diffs: the toggle is absent, content shows directly.
    fireEvent.click(screen.getByText('guide.md'))
    await act(async () => {})
    expect(screen.queryByRole('tab', { name: 'detail.diff' })).toBeNull()
    expect(screen.getByLabelText('detail.back')).toBeTruthy()
  })

  it('the back button returns to the list', async () => {
    renderTab()
    await act(async () => {})
    fireEvent.click(screen.getByText('agent.ts'))
    await act(async () => {})
    fireEvent.click(screen.getByLabelText('detail.back'))
    expect(screen.getByText('guide.md')).toBeTruthy()
    expect(screen.queryByLabelText('detail.back')).toBeNull()
  })

  it('detail actions: copy always, folder/IDE behind the probed catalog', async () => {
    const copyPath = vi.fn(async () => true)
    const revealFolder = vi.fn()
    const openInIde = vi.fn()
    renderTab({ copyPath, revealFolder, openInIde, apps: ['finder', 'cursor'] })
    await act(async () => {})
    fireEvent.click(screen.getByText('agent.ts'))
    await act(async () => {})
    // Copy path sits inline beside edit; opening in the IDE lives in ⋯.
    expect(screen.getByLabelText('action.edit')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('action.copyPath'))
    expect(copyPath).toHaveBeenCalledWith('src/agent.ts')
    fireEvent.click(screen.getByLabelText('action.showInFolder'))
    expect(revealFolder).toHaveBeenCalledWith('src/agent.ts')
    expect(screen.queryByLabelText('action.openIDE')).toBeNull()
    fireEvent.click(screen.getByLabelText('action.more'))
    fireEvent.click(screen.getByText('action.openIDE'))
    expect(openInIde).toHaveBeenCalledWith('src/agent.ts', 'cursor')
  })

  it('hides the folder/IDE gestures until the probe answers with a handler', async () => {
    renderTab({ apps: null })
    await act(async () => {})
    fireEvent.click(screen.getByText('agent.ts'))
    await act(async () => {})
    expect(screen.getByLabelText('action.copyPath')).toBeTruthy()
    expect(screen.queryByLabelText('action.showInFolder')).toBeNull()
    expect(screen.queryByText(/action\.openIDE/)).toBeNull()
  })

  it('the ⋯ menu lists every probed IDE as its own row', async () => {
    const openInIde = vi.fn()
    renderTab({ openInIde, apps: ['finder', 'cursor', 'vscode'] })
    await act(async () => {})
    fireEvent.click(screen.getByText('agent.ts'))
    await act(async () => {})
    fireEvent.click(screen.getByLabelText('action.more'))
    expect(screen.queryByText('action.openIDE')).toBeNull()
    fireEvent.click(screen.getByText('action.openIDE · Visual Studio Code'))
    expect(openInIde).toHaveBeenLastCalledWith('src/agent.ts', 'vscode')
    fireEvent.click(screen.getByLabelText('action.more'))
    fireEvent.click(screen.getByText('action.openIDE · Cursor'))
    expect(openInIde).toHaveBeenLastCalledWith('src/agent.ts', 'cursor')
  })

  it('an outside-workspace file opens the same detail view (Remote read resolves it)', async () => {
    const readFile = vi.fn(async () => ({
      ok: true as const,
      value: { path: '/tmp/artifact.html', kind: 'text', content: '<b>hi</b>', truncated: false } satisfies FilePreviewRead,
    }))
    renderTab({
      readFile,
      listFiles: vi.fn(async () => ({
        ok: true as const,
        value: { entries: [entry('/tmp/artifact.html', 1)], asOfSeq: 1, truncated: false },
      })),
    })
    await act(async () => {})
    fireEvent.click(screen.getByText('artifact.html'))
    await act(async () => {})
    expect(readFile).toHaveBeenCalledWith('s1', '/tmp/artifact.html')
    expect(screen.getByLabelText('detail.back')).toBeTruthy()
  })

  it('an openResource-claimed address lands directly on the detail view', async () => {
    const { readFile } = renderTab({
      navigation: { address: 'dsh-resource://file/session/s1/src/agent.ts', revision: 1 },
    })
    await act(async () => {})
    expect(screen.getByLabelText('detail.back')).toBeTruthy()
    expect(readFile).toHaveBeenCalledWith('s1', 'src/agent.ts')
  })

  it('a page re-open after backing out re-applies the navigation selection', async () => {
    renderTab({ navigation: { params: { path: 'src/agent.ts' }, revision: 1 } })
    await act(async () => {})
    expect(screen.getByLabelText('detail.back')).toBeTruthy()
  })

  it('navigation params land directly on the detail view', async () => {
    const { readFile } = renderTab({ navigation: { params: { path: 'src/agent.ts' }, revision: 1 } })
    await act(async () => {})
    expect(screen.getByLabelText('detail.back')).toBeTruthy()
    expect(readFile).toHaveBeenCalledWith('s1', 'src/agent.ts')
  })

  it('narrows the list by the search term', async () => {
    const { container } = renderTab()
    await act(async () => {})
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'guide' } })
    // The matched name renders split around a <mark>, so query by the row's title.
    expect(container.querySelector('[title="src/agent.ts"]')).toBeNull()
    expect(container.querySelector('[title="docs/guide.md"]')).not.toBeNull()
  })

  it('refresh re-fetches the list', async () => {
    const listFiles = vi.fn(async () => ({ ok: true as const, value: LIST }))
    renderTab({ listFiles })
    await act(async () => {})
    expect(listFiles).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'list.refresh' }))
    await act(async () => {})
    expect(listFiles).toHaveBeenCalledTimes(2)
  })

  it('the pane reload gesture re-reads the open file and shows the fresh content', async () => {
    const readFile = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, value: { path: 'src/agent.ts', kind: 'text', content: 'const a = 1', truncated: false } satisfies FilePreviewRead })
      .mockResolvedValueOnce({ ok: true as const, value: { path: 'src/agent.ts', kind: 'text', content: 'const b = 2', truncated: false } satisfies FilePreviewRead })
    renderTab({ readFile })
    await act(async () => {})
    fireEvent.click(screen.getByText('agent.ts'))
    await act(async () => {})
    expect(readFile).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).toContain('const a = 1')

    fireEvent.click(screen.getByRole('button', { name: 'action.reload' }))
    await act(async () => {})
    expect(readFile).toHaveBeenCalledTimes(2)
    expect(readFile).toHaveBeenLastCalledWith('s1', 'src/agent.ts')
    expect(document.body.textContent).toContain('const b = 2')
  })

  it('loads and saves a large file without reverting to the bounded read', async () => {
    const readFile = vi.fn(async () => ({ ok: true as const, value: { path: 'src/agent.ts', kind: 'too-large', size: 6_962_354 } satisfies FilePreviewRead }))
    const readFullFile = vi.fn(async () => ({ ok: true as const, value: READ }))
    const writeFile = vi.fn(async () => ({ ok: true as const, value: { ok: true as const } }))
    renderTab({ readFile, readFullFile, writeFile })
    await act(async () => {})
    fireEvent.click(screen.getByText('agent.ts'))
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'action.edit' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'local.loadFull' }))
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'action.edit' }))
    fireEvent.change(screen.getByLabelText('edit.label'), { target: { value: 'const b = 2' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'edit.save' })) })
    expect(writeFile).toHaveBeenCalledWith('s1', 'src/agent.ts', 'const b = 2', 'const a = 1')
    expect(readFullFile).toHaveBeenCalledTimes(2)
    expect(readFile).toHaveBeenCalledTimes(1)
  })

  it('a failed reload keeps the old read and the next one recovers', async () => {
    const readFile = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, value: READ })
      .mockResolvedValueOnce({ ok: false as const, error: { code: 'io', message: 'disk gone' } })
      .mockResolvedValueOnce({ ok: true as const, value: { path: 'src/agent.ts', kind: 'text', content: 'const b = 2', truncated: false } satisfies FilePreviewRead })
    renderTab({ readFile })
    await act(async () => {})
    fireEvent.click(screen.getByText('agent.ts'))
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: 'action.reload' }))
    await act(async () => {})
    expect(document.body.textContent).toContain('state.error')

    fireEvent.click(screen.getByRole('button', { name: 'action.reload' }))
    await act(async () => {})
    expect(document.body.textContent).toContain('const b = 2')
  })
})
