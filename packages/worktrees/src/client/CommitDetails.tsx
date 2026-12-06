/**
 * The commit details surface: the right pane once a commit is selected —
 * a 48px toolbar (short sha left, copy + open right), then the content in a
 * fixed order: subject → author/time → one-line add/del summary → the file
 * list → the selected file's diff. Branch/repo/dirty are deliberately not
 * repeated (the drawer header already carries them). File rows are 38px with
 * adaptive-path truncation and right-aligned counts.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { IconCopyOutlineMedium, IconFolderOpenOutlineMedium } from './icons.tsx'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  PreviewChrome, StructuredLabels,
} from '@khorsheed/dsh-client-ui-content-preview/src/client/index.ts'
import { ContentPane } from '@khorsheed/dsh-client-ui-content-preview/src/client/index.ts'
import type { ChangedFile, CommitInfo, FileDiffResult, ReadFileResult } from '../types.ts'
import type { DetailView } from './store.ts'
import { DiffView } from './DiffView.tsx'
import { absolutePath, isDeleted, previewTranslator, toPreviewRead } from './preview.ts'
import { relativeTime } from './FileTree.tsx'
import { formatCount } from './Overview.tsx'
import css from './CommitDetails.module.css'

/** Props of the commit details. */
export interface CommitDetailsProps {
  /** The selected commit. */
  commit: CommitInfo
  /** The commit's changed files. */
  files: readonly ChangedFile[]
  /** The commit's message body (after the subject), or null until fetched. */
  body: string | null
  /** The currently selected file (drives the inline diff), or null. */
  selectedPath: string | null
  /** The fetched diff for the selected file. */
  diff: FileDiffResult | null
  /** The fetched content for the selected file. */
  content: ReadFileResult | null
  detailView: DetailView
  /** Whether the selected file has a change record. */
  hasDiff: boolean
  /** Called when a file row is clicked. */
  onSelectFile: (path: string) => void
  onViewChange: (view: DetailView) => void
  /** Back to the file list (clears the selected file). */
  onBack: () => void
  /** Copy the commit sha; resolves true only on acceptance. */
  copySha: (sha: string) => Promise<boolean>
  /** Open the repository folder with the host application; undefined when the open-in-app probe found no file manager. */
  openFolder: (() => void) | undefined
  /** The worktree's absolute root, for the pane's resolved display path. */
  repoRoot: string
  /** Builds one file's host-open gestures (the tab owns the probed apps). */
  paneChrome: (path: string) => PreviewChrome
  /** The pane's structured-render chrome. */
  labels: StructuredLabels
  /** Locale-bound translator. */
  t: TranslateNS<'worktrees'>
}

/** The commit details. */
export function CommitDetails({
  commit, files, body, selectedPath, diff, content, detailView, hasDiff,
  onSelectFile, onViewChange, onBack, copySha, openFolder, repoRoot, paneChrome, labels, t,
}: CommitDetailsProps): ReactNode {
  void hasDiff
  const { added, removed } = useMemo(() => ({
    added: sum(files, 'additions'),
    removed: sum(files, 'deletions'),
  }), [files])

  // The body is collapsed by default so prose does not flood the pane; reset it
  // when a different commit is selected.
  const [bodyOpen, setBodyOpen] = useState(false)
  useEffect(() => { setBodyOpen(false) }, [commit.sha])

  const selectedFile = selectedPath === null ? undefined : files.find(file => file.path === selectedPath)

  return (
    <div className={css.root}>
      <div className={css.content}>
        <div className={css.titleBlock}>
          <div className={css.titleText}>
            <div className={css.subject}>{commit.subject}</div>
            <div className={css.meta}>
              <span className={css.metaText}>{t('commit.meta', { sha: commit.sha, author: commit.author, time: relativeTime(commit.time) })}</span>
              {body !== null && body !== '' && (
                <button
                  type="button"
                  className={css.bodyToggle}
                  aria-expanded={bodyOpen}
                  onClick={() => { setBodyOpen(open => !open) }}
                >
                  {bodyOpen ? t('commit.hideBody') : t('commit.showBody')}
                </button>
              )}
            </div>
            {bodyOpen && body !== null && body !== '' && <div className={css.body}>{body}</div>}
          </div>
          <span className={css.titleActions}>
            <button type="button" className={css.action} title={t('action.copy')} onClick={() => { void copySha(commit.sha) }}>
              <IconCopyOutlineMedium />
            </button>
            {openFolder !== undefined && (
              <button type="button" className={css.action} title={t('action.openFolder')} onClick={openFolder}>
                <IconFolderOpenOutlineMedium />
              </button>
            )}
          </span>
        </div>
        <div className={css.summary}>{t('commit.summary', { count: formatCount(files.length), add: formatCount(added), del: formatCount(removed) })}</div>

        <div className={css.filesHeader}>{t('commit.changedFiles')} <span className={css.filesCount}>{formatCount(files.length)}</span></div>
        <div className={css.fileTable}>
          <div className={css.fileHeader}>
            <span className={css.colPath}>{t('commit.file')}</span>
            <span className={css.colStatus}>{t('commit.status')}</span>
            <span className={css.colStats}>{t('commit.delta')}</span>
          </div>
          {files.map(file => (
            <button
              key={file.path}
              type="button"
              className={`${css.fileRow} ${selectedPath === file.path ? css.fileRowSelected : ''}`}
              onClick={() => { onSelectFile(file.path) }}
            >
              <span className={css.colPath} title={file.path}>{file.path}</span>
              <span className={`${css.colStatus} ${css[`status_${file.status === '??' ? 'untracked' : file.status}`] ?? ''}`}>{file.status}</span>
              {(file.additions !== null || file.deletions !== null) && (
                <span className={css.colStats}>
                  {(file.additions ?? 0) > 0 && <span className={css.add}>+{formatCount(file.additions ?? 0)}</span>}
                  {(file.deletions ?? 0) > 0 && <span className={css.del}>−{formatCount(file.deletions ?? 0)}</span>}
                </span>
              )}
            </button>
          ))}
        </div>

        {selectedPath !== null && (
          <div className={css.diff}>
            <ContentPane
              path={selectedPath}
              read={toPreviewRead({
                path: selectedPath,
                deleted: isDeleted(selectedFile),
                untracked: false,
                error: null,
                content,
                image: null,
              })}
              loading={false}
              error={null}
              displayPath={absolutePath(repoRoot, selectedPath)}
              onCopyPath={async () => copySha(absolutePath(repoRoot, selectedPath))}
              chrome={paneChrome(selectedPath)}
              labels={labels}
              t={previewTranslator(t)}
              {...(diff === null ? {} : { diffView: <DiffView diff={diff.diff} onShowContent={() => onViewChange('content')} t={t} /> })}
              view={detailView}
              onViewChange={onViewChange}
              onBack={onBack}
              embedded
            />
          </div>
        )}
      </div>
    </div>
  )
}

/** Sum a numeric field across changed files (null counts count as 0). */
function sum(files: readonly ChangedFile[], key: 'additions' | 'deletions'): number {
  return files.reduce((total, file) => total + (file[key] ?? 0), 0)
}
