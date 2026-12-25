/**
 * Video studio, host half: provides the `videoStudio` service (shows,
 * projects, settings layers, media jobs) and mounts its Remote face for the
 * 剪辑 panel. State lives under $DSH_HOME/state/video-studio; media files stay
 * where the user keeps them. Speaker separation and transcription run on the
 * optional `transcribe` service (@khorsheed/dsh-transcribe). The model tools are the separate `./tool` entry,
 * granted by the dsh-video preset.
 *
 * @module @khorsheed/dsh-video-studio
 */
import type { Context } from '@deepseek-ai/cordis'
import { VideoStudioRemoteService } from './remote.ts'
import { VideoStudioService, type TranscribeEngine } from './service.ts'

export { VideoStudioService } from './service.ts'
export { VideoStudioRemoteService } from './remote.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    videoStudio: VideoStudioService
  }
}

export interface VideoStudioConfig {
  /** Override the state directory (default $DSH_HOME/state/video-studio). */
  stateDir?: string
}

export const name = 'video-studio'

export function apply(ctx: Context, config: VideoStudioConfig = {}): void {
  // 分人与转写 runs on the optional local transcription plugin, probed per job
  const service = new VideoStudioService(config.stateDir, ctx.logger as unknown as Console, () => ctx.get('transcribe') as TranscribeEngine | undefined)
  ctx.provide('videoStudio', service)
  const source = {
    mode: 'video',
    async list(sessions: readonly { id: string }[]) {
      const rows = await service.projectCatalog(sessions.map(row => row.id))
      return rows.map(row => ({ id: row.id, title: row.name, sessionIds: row.sessionIds,
        task: { preset: 'dsh-video', sessions: row.sessionIds,
          async bind(id: string) { await service.bind(id, row.id); return true },
        },
       }))
    },
  }
  ctx.inject?.(['personalProjects' as never], scope => {
    const catalog = scope.get('personalProjects' as never) as { register(entry: typeof source): () => void } | undefined
    if (catalog?.register) scope.effect(() => catalog.register(source), 'video: project discovery')
  })
  ctx.effect(() => () => service.dispose(), 'video-studio: jobs')
  void service.sweepCaches().catch(() => {})
  ctx.plugin(VideoStudioRemoteService, {})
}
