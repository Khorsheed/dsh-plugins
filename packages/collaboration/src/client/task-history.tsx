import { useEffect, useState } from 'react'
import type { HistoryFilter, HistoryGroup, HistoryView } from '../task-history.ts'
import css from './style.module.css'

export interface TaskPeer {
  id: string
  name: string
  workspaceId?: string
}
export async function machineTasks<T>(body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/collaboration.task-history', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) throw Error('开发机任务记录暂不可用。')
  return response.json()
}
const stamp = (time: number) =>
  new Date(time).toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
type OpenHistory = (peer: TaskPeer, issues: boolean) => void
export function TaskHistoryEntry({ peer, open }: { peer: TaskPeer; open: OpenHistory }) {
  const [summary, setSummary] = useState<Pick<HistoryView, 'latestReceived' | 'issues'>>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const load = () =>
      machineTasks<HistoryView>({ id: peer.id, method: 'history' }, controller.signal).then(
        (value) => {
          if (!controller.signal.aborted) {
            setSummary(value)
            setFailed(false)
          }
        },
        () => {
          if (!controller.signal.aborted) setFailed(true)
        },
      )
    void load()
    const timer = setInterval(() => {
      if (!document.hidden) void load()
    }, 30000)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [peer.id])
  return (
    <div className={css.historyEntry}>
      <small>
        {failed
          ? '无法读取最近请求'
          : summary
            ? summary.latestReceived
              ? '最近收到请求　' + stamp(summary.latestReceived)
              : '尚未收到请求'
            : '正在读取请求时间…'}
      </small>
      <button onClick={() => open(peer, false)}>任务历史 →</button>
      {!!summary?.issues && <button onClick={() => open(peer, true)}>{summary.issues} 项需关注</button>}
    </div>
  )
}
export function MachineHistory({
  peer,
  self,
  issues,
  onBack,
}: {
  peer: TaskPeer
  self: string
  issues: boolean
  onBack: () => void
}) {
  const [filter, setFilter] = useState<HistoryFilter>({ issues }),
    [group, select] = useState<HistoryGroup>(),
    [view, setView] = useState<HistoryView>(),
    [error, setError] = useState(''),
    [revision, refresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    setView(undefined)
    machineTasks<HistoryView>(
      { id: peer.id, method: 'history', filter: { ...filter, group: group?.key } },
      controller.signal,
    ).then(
      (v) => {
        if (!controller.signal.aborted) setView(v)
      },
      () => {
        if (!controller.signal.aborted) setError('读取失败，请重试。')
      },
    )
    return () => controller.abort()
  }, [peer.id, filter, group, revision])
  const route = (incoming: boolean) => (incoming ? peer.name + ' → ' + self : self + ' → ' + peer.name)
  const pick = (key: 'sender' | 'recipient', label: string, values: string[]) => (
    <label>
      {label}
      <select value={filter[key] ?? ''} onChange={(e) => setFilter({ ...filter, [key]: e.target.value, offset: 0 })}>
        <option value="">全部</option>
        {(['self', 'peer'] as const).map((host) => (
          <optgroup key={host} label={host === 'self' ? self : peer.name}>
            <option value={host}>{host === 'self' ? self : peer.name} · 全部</option>
            {values
              .filter((v) => v.startsWith(host + '/'))
              .map((v) => (
                <option key={v} value={v}>
                  {v.slice(v.indexOf('/') + 1)}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </label>
  )
  return (
    <section className={css.history}>
      <header>
        <button onClick={() => (group ? select(undefined) : onBack())}>
          ‹ {group ? '返回会话列表' : '我的开发机'}
        </button>
        <button onClick={() => refresh(revision + 1)}>刷新</button>
      </header>
      <h2>{group?.title || '任务历史'}</h2>
      {group ? (
        <>
          <strong>{route(group.incoming)}</strong>
          <small>发起会话 ID　{group.sessionId}</small>
        </>
      ) : (
        <>
          <div className={css.historyFilters}>
            {pick('sender', '发出者', view?.senders ?? [])}
            {pick('recipient', '接收者', view?.recipients ?? [])}
            <label>
              发起 Session ID
              <input
                type="search"
                placeholder="短 ID 或完整 ID"
                value={filter.session ?? ''}
                onChange={(e) => setFilter({ ...filter, session: e.target.value, offset: 0 })}
              />
            </label>
          </div>
          <label>
            <input
              type="checkbox"
              checked={!!filter.issues}
              onChange={(e) => setFilter({ ...filter, issues: e.target.checked, offset: 0 })}
            />{' '}
            只看需关注
          </label>
        </>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !view ? (
        <p role="status">正在读取…</p>
      ) : group ? (
        (view.details ?? []).map(({ task, receipt }) => (
          <article key={task.id}>
            <time>{stamp(group.incoming && receipt ? receipt.receivedAt : task.sentAt)}</time>
            <div>{task.operation === 'invite' ? '邀请成员「' + task.recipient + '」' : task.text}</div>
            {receipt?.reply && <blockquote>{receipt.reply}</blockquote>}
            <details>
              <summary>
                {receipt?.error
                  ? '执行异常'
                  : receipt?.finishedAt
                    ? '已完成'
                    : Date.now() - task.sentAt >= 120000
                      ? receipt
                        ? '回复超时'
                        : '等待接收确认超时'
                      : receipt
                        ? '已接收'
                        : '等待接收'}
              </summary>
              <p>
                {task.sender} → {task.recipient}
              </p>
              <p>{stamp(task.sentAt)} 发起请求</p>
              {receipt && <p>{stamp(receipt.receivedAt)} 执行宿主已接收</p>}
              {receipt?.finishedAt && (
                <p>
                  {stamp(receipt.finishedAt)} {receipt.error ?? '已完成'}
                </p>
              )}
              {receipt?.sessionId && <p>执行会话 ID　{receipt.sessionId}</p>}
              <small>请求 ID　{task.id}</small>
            </details>
          </article>
        ))
      ) : (
        <>
          <small>{view.total} 个会话 · 最近请求优先</small>
          {view.groups.map((g) => (
            <button className={css.historyRow} key={g.key} onClick={() => select(g)}>
              <strong>{g.title || g.sessionId}</strong>
              <time>{stamp(g.latest)}</time>
              <small>
                {route(g.incoming)} · {g.sessionId.replace(/^session-/, '').slice(0, 8)} · {g.count} 条请求
              </small>
              {!!g.issues && <small>{g.issues} 项需关注</small>}
            </button>
          ))}
          {!view.groups.length && <p>没有匹配的会话。</p>}
          {view.total > 25 && (
            <footer>
              <button
                disabled={!filter.offset}
                onClick={() => setFilter({ ...filter, offset: Math.max(0, (filter.offset ?? 0) - 25) })}
              >
                上一页
              </button>
              <button
                disabled={(filter.offset ?? 0) + 25 >= view.total}
                onClick={() => setFilter({ ...filter, offset: (filter.offset ?? 0) + 25 })}
              >
                下一页
              </button>
            </footer>
          )}
        </>
      )}
    </section>
  )
}
