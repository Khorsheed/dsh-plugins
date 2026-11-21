import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { avatarChoices, avatarOf, type Profile } from '../profile.ts'
import css from './people.module.css'

export function ProfileEditor({ profile, save, close }: { profile: Profile; save: (value: Profile) => Promise<void>; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(profile.name), [avatar, setAvatar] = useState(profile.avatar)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true); setError('')
    try { await save({ name: name.trim(), avatar }); close() }
    catch (e) { setError(e instanceof Error ? e.message : '保存失败，请重试。'); setBusy(false) }
  }
  return <dialog ref={dialog} className={css.profileDialog} aria-label="编辑我的资料" onClose={close}>
    <form onSubmit={submit}><h3>编辑我的资料</h3>
      <div className={css.profileName}><span className={css.avatar} aria-hidden>{avatarOf({ name, avatar })}</span>
        <label>显示名称<input required maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label></div>
      <label>头像<select value={avatar} onChange={e => setAvatar(e.target.value)}>{avatarChoices.map(a => <option key={a} value={a}>{a || '名字首字'}</option>)}</select></label>
      {error && <p role="alert">{error}</p>}
      <footer><Button variant="outline" onClick={close}>取消</Button><Button type="submit" variant="primary" disabled={busy || !name.trim()}>保存</Button></footer>
    </form></dialog>
}
