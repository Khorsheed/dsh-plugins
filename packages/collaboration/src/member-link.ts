/** An invitation identifies a host/member grant; it is not an authentication credential. */
export const applicationPath = /^\/collaboration\/join\/([\w-]{1,100})\/([\w-]{1,100})$/
export function memberLink(input: unknown): URL {
  if (typeof input !== 'string' || input.length > 4096) throw Error('invalid-invitation')
  const url = new URL(input.trim())
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (!(url.protocol === 'https:' || url.protocol === 'http:' && loopback) || url.username || url.password || url.hash) throw Error('invalid-invitation')
  if (applicationPath.test(url.pathname) && !url.search) return url
  if (url.pathname !== '/' || [...url.searchParams].length !== 2 || !/^[\w-]{1,100}$/.test(url.searchParams.get('collaborationHost') ?? '') || !/^[\w-]{1,100}$/.test(url.searchParams.get('member') ?? '')) throw Error('invalid-invitation')
  return url
}

/** A local bookmark holds only the canonical invitation URL and an optional display title. */
export function bookmarkLink(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) throw Error('请粘贴工作区或会话的协作邀请链接。')
  const url = new URL(value.trim())
  const fragment = new URLSearchParams(url.hash.slice(1))
  const title = fragment.get('title') ?? ''
  if (url.hash && (fragment.size !== 1 || !title.trim() || title.length > 200 || /[\u0000-\u001f\u007f]/.test(title))) throw Error('邀请链接包含无效的名称。')
  url.hash = ''
  if (!applicationPath.test(url.pathname) || url.search) throw Error('请粘贴工作区或会话的协作邀请链接。')
  return { address: memberLink(url.href).href, title: title.trim().slice(0, 80) }
}
