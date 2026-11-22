import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { LibraryAssessment, LibraryOutcome } from '../types.ts'
import type { LibraryNavParams } from '../nav-line.ts'

interface DestinationHost {
  createRetake: (request: { projectId: string; resourceId: string; nodeId: string }) => Promise<RemoteResult<LibraryOutcome<{ assessment: LibraryAssessment }>>>
  open: (params: LibraryNavParams) => void
}

/** A card door starts the retake it names; an automatic follower only opens the station. */
export async function openLibraryDestination(params: LibraryNavParams, userInitiated: boolean, host: DestinationHost): Promise<void> {
  if (!userInitiated || params.view !== 'station' || params.retake !== true) {
    host.open(params)
    return
  }
  try {
    const result = await host.createRetake({ projectId: params.projectId, resourceId: params.resourceId, nodeId: params.nodeId })
    if (result.ok && result.value.ok) {
      host.open({ view: 'quiz', projectId: params.projectId, resourceId: params.resourceId, quizId: result.value.assessment.id })
      return
    }
  } catch {
    // A stale miss list leaves the station's existing retake action as the fallback.
  }
  host.open(params)
}
