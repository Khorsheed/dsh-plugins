import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { LibraryService } from '../../packages/library/src/service.ts'
import { seedGame } from '../../packages/collaboration/dev/seed-game.mts'

export async function seed(home: string, rpc: (method: string, args: object) => Promise<any>, games = true, discovery = false) {
  const service = new LibraryService({ get: () => undefined, effect: () => () => {} } as any,
    { stateRoot: join(home, 'state/dsh-library') })
  const places = []
  for (const label of ['甲', '乙']) {
    const title = '数学' + label
    const path = await mkdtemp(join(home, 'documents/book-'))
    const { workspace } = await rpc('workspace/create', { request: { path } })
    const { sessionId } = await rpc('session/create', { request: { workspaceId: workspace.workspaceId, agentPreset: 'dsh-learning' } })
    await rpc('session/rename', { request: { sessionId, title } })
    const made = await service.createProject({ name: title })
    assert(made.ok)
    const projectId = made.project.id
    const added = await service.putResource({ projectId, kind: 'book', title: discovery && label === '甲' ? 'Introduction to Linear Algebra' : title, origin: 'authored',
      toc: [{ title: '位移' }, ...(discovery ? [{ title: 'Solving Linear Equations' }] : [])], tocSource: { by: 'model' } })
    assert(added.ok)
    const resourceId = added.resource.id
    const bridge = process.argv.includes('--delivery') && label === '甲'
    const nodeId = bridge ? 'bridge-vector-numpy' : 'n1'
    assert((await service.draftRoadmap({ projectId, resourceId,
      nodes: [{ id: nodeId, title: bridge ? '衔接站 · 空间向量与 NumPy' : '位移', gate: 'quiz', covers: [{ ref: resourceId, locator: '1' }] }] })).ok)
    assert((await service.adoptRoadmap({ projectId, resourceId })).ok)
    if (bridge) {
      assert((await service.setBinding(sessionId, { projectId, resourceId })).ok)
      places.push({ title, sessionId, kind: 'library', params: { projectId, resourceId, view: 'book' } })
      continue
    }
    const common = { target: { kind: 'topic' }, evidence: { kind: 'knowledge' } } as const
    const paper = await service.putQuiz({ projectId, quiz: { scope: { resourceId, nodeId }, questions: [
      { ...common, id: 'q1', kind: 'choice', prompt: title + ' · 选择距离单位', options: ['米', '秒'], answer: '米' },
      { ...common, id: 'q2', kind: 'free', prompt: title + ' · 写出公式', answer: '速度乘时间' },
      { ...common, id: 'q3', kind: 'free', prompt: title + ' · 画出轨迹', answer: '直线' },
    ] } })
    assert(paper.ok)
    assert((await service.setBinding(sessionId, { projectId, resourceId })).ok)
    assert.equal((await rpc('library/boundTarget', { sessionId })).projectId, projectId)
    places.push({ title, sessionId, kind: 'library', params: { projectId, resourceId, quizId: paper.quiz.id, view: 'quiz' } })
    if (!games) continue
    const gameTitle = '流星' + label
    const game = await seedGame(home, (method, args: any) => {
      if (method === 'session/create') args.request.agentPreset = 'dsh-gamedev'
      return rpc(method, args)
    }, gameTitle)
    const state = await rpc('game/state', { sessionId: game.sessionId })
    assert.equal(state.bound.id, game.project.id)
    places.push({ title: gameTitle, sessionId: game.sessionId, kind: 'game', params: { projectId: game.project.id, view: 'play' } })
  }
  return places
}
