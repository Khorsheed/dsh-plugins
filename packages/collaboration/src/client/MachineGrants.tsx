import { useState } from 'react'
import { machineTasks, type TaskPeer } from './task-peers.ts'
import css from './style.module.css'

const labels = { none: '未授权', pending: '等待对方处理', granted: '已授权', releasing: '正在放弃授权', denied: '对方已拒绝' }

export function MachineGrants({ peer, workspaces, refresh }: { peer: TaskPeer; workspaces: readonly { id: string; name: string }[]; refresh(): void }) {
  const [form, setForm] = useState<'workspace' | 'release' | 'revoke' | null>(null)
  const [workspace, setWorkspace] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [versions, setVersions] = useState<{term: number; remoteTerm?: number}>({term: peer.term})
  function openForm(next: 'workspace' | 'release') {
    setVersions({ term: peer.term, ...(peer.remoteTerm !== undefined ? { remoteTerm: peer.remoteTerm } : {}) })
    setWorkspace(peer.workspaceId ?? ''); setError(''); setForm(next)
  }
  const pending = peer.decision === 'pending' && !peer.workspaceId
  const localName = workspaces.find(w => w.id === peer.workspaceId)?.name
  async function send(method: string, enabled?: boolean) {
    setBusy(true); setError('')
    try { await machineTasks({ method, enabled, id: peer.id, workspaceId: workspace, ...(form ? versions : {}) }); setForm(null); refresh() }
    catch (e) { setError(e instanceof Error ? e.message : '操作失败。'); refresh() }
    finally { setBusy(false) }
  }
  return <>
    <div className={css.grantRow}><div>↗　在{peer.name}上创建和使用 agent<small>{labels[peer.outgoing]}{peer.outgoing === 'granted' && peer.remoteWorkspace ? ' · ' + peer.remoteWorkspace : ''}</small></div>
      {peer.outgoing === 'granted' ? <button disabled={busy || !peer.supported} onClick={() => openForm('release')}>放弃授权</button>
        : peer.outgoing !== 'pending' && peer.outgoing !== 'releasing' && <button disabled={!peer.supported || busy} onClick={() => void send('request')}>请求授权</button>}
    </div>
    <div className={css.grantRow}><div>↙　允许{peer.name}在本机创建和使用 agent<small>{peer.workspaceId ? '已授权 · ' + (localName ?? '原工作区已移除') : pending ? '对方已请求授权' : peer.decision === 'denied' ? '已拒绝' : '未授权'}</small></div>
      <button disabled={busy} onClick={() => openForm('workspace')}>{pending ? '查看请求' : peer.workspaceId ? '管理' : '授权'}</button>
    </div>
    {peer.backgroundTasks !== undefined && <label className={css.accessRow}>
      <span>后台接收远程任务 <small>{peer.backgroundTasks ? '定期检查任务，仅在已授权的工作区执行' : '仅在主动同步或处理任务时接收'}</small></span>
      <input type="checkbox" role="switch" aria-label={'后台接收来自' + peer.name + '的任务'} checked={peer.backgroundTasks}
        disabled={busy} onChange={e => void send('background', e.target.checked)} />
    </label>}
    {form && <form className={css.form} onSubmit={e => { e.preventDefault(); void send(form === 'workspace' ? 'allow' : form) }}>
      {form === 'workspace' ? <><strong>{pending ? peer.name + '请求在本机创建和使用 agent' : '管理本机授权'}</strong>
        <label>本机工作区<select required value={workspace} onChange={e => setWorkspace(e.target.value)}>
          <option value="">选择工作区</option>{workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <small>对方可在所选工作区创建 Room 成员，并向这些成员发送任务。</small></>
        : <strong>{form === 'release' ? '放弃在对方工作区使用 agent 的授权？' : '撤销对方在本机使用 agent 的授权？'}</strong>}
      <div className={css.formActions}>{form === 'workspace' && peer.workspaceId && <button type="button" disabled={busy} onClick={() => setForm('revoke')}>撤销授权</button>}
        <button type="button" disabled={busy} onClick={() => setForm(null)}>取消</button>
        {form === 'workspace' && pending && <button type="button" disabled={busy} onClick={() => void send('deny')}>拒绝</button>}
        <button className={css.submit} disabled={busy || form === 'workspace' && !workspace}>{form === 'workspace' ? pending ? '同意授权' : '保存授权' : form === 'release' ? '确认放弃' : '确认撤销'}</button>
      </div>
    </form>}
    {error && <p role="alert">{error}</p>}
  </>
}
