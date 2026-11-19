/** Seed the first turn on the local demo board. The native tree hides never-started sessions. */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const { createUserMessage } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href)

export const inject = ['sessions', 'canvasBoard']
export function apply(ctx) {
  ctx.on('canvas/binding-changed', async (sessionId, canvasId) => {
    if (!canvasId) return
    const board = await ctx.canvasBoard.sharedBoard(sessionId)
    const session = ctx.sessions.get(sessionId)
    if (!session || board?.title !== '捕捉流星 · 试玩笔记' || session.snapshotEvents().some(e => e.type === 'turn/start')) return
    session.append('turn/start', { turn: 1 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '欢迎来到流星试玩会。打开右侧「画布」记录反馈，或在「游戏开发」里试玩捕捉流星。' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  })
}
