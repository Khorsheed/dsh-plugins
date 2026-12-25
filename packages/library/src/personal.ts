import type { LibraryService } from './service.ts'

/** Project discovery only returns the public station and paper fields. Never send answers or handwriting. */
export function studyContext(service: Pick<LibraryService, 'getRoadmap' | 'listAssessments'>, projectId: string, resourceId: string) {
  return async ({ station, quiz, offset = 0 }: { station?: string, quiz?: string, offset?: number }) => {
    const scope = { projectId, resourceId }
    const { roadmap } = await service.getRoadmap(scope)
    const nodes = roadmap?.nodes ?? []
    const selected = station ? nodes.find(n => n.id === station) : nodes.find(n => n.state === 'current')
    if (station && !selected) return { error: 'Unknown station in this book.' }
    const papers = (await service.listAssessments(scope)).assessments
      .filter(p => !p.supersededBy && p.type !== 'practice' && p.scope.resourceId === resourceId)
    const paper = quiz ? papers.find(p => p.id === quiz) : undefined
    if (quiz && (!paper || (station && paper.scope.nodeId !== station))) return { error: 'Paper unavailable for this selection.' }
    const node = paper ? nodes.find(n => n.id === paper.scope.nodeId) : selected
    const notes = node?.notes?.text ?? ''
    const questions = paper?.questions ?? []
    return {
      ...(!station && !quiz && { stations: nodes.slice(offset, offset + 32).map(({ id, title, state, gate }) =>
        ({ id, title, state, gate })), ...(nodes.length > offset + 32 && { nextStationOffset: offset + 32 }) }),
      ...(node && { station: { id: node.id, title: node.title, gate: node.gate, state: node.state,
        goals: node.goals.slice(0, 10), points: node.points?.map(({ id, title }) => ({ id, title })),
        ...(station && !quiz && { lesson: notes.slice(offset, offset + 2400),
          ...(notes.length > offset + 2400 && { nextLessonOffset: offset + 2400 }) }) } }),
      papers: papers.filter(p => !node || p.scope.nodeId === node.id).slice(-8)
        .map(p => ({ id: p.id, station: p.scope.nodeId, count: p.questions?.length })),
      ...(paper && { paper: { id: paper.id, questions: questions.slice(offset, offset + 5)
        .map(({ id, prompt, options }) => ({ id, prompt: prompt.slice(0, 800), options })),
        ...(questions.length > offset + 5 && { nextOffset: offset + 5 }) } }),
    }
  }
}
