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
