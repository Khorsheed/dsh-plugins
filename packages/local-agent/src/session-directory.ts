import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-working-directory'

/** Read the committed working directory, retaining the original-project fallback for minimal compositions. */
export function sessionWorkingDirectory(ctx: Context, session: Session): string | undefined {
  return ctx.get('workingDirectory')?.get?.(session) ?? session.header.cwd
}
