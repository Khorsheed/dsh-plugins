/**
 * The `library_notes` tool (moved verbatim from tool-definition.ts; the shared
 * helpers and schemas are in `tools/kit.ts`).
 *
 * @module @khorsheed/dsh-library/tools/notes
 */
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { jsonOutput, landed, unwrap, type ToolKit } from './kit.ts'

/** Build the `library_notes` tool over the shared kit. */
export function libraryNotesTool(kit: ToolKit): ToolDefinition {
  const { service, projectOf, resourceOf, textbookParams } = kit
  return defineTool({
    name: 'library_notes',
    description:
      'Write or rewrite a station\'s 讲义 (markdown, math in $…$) for THIS learner. The 讲义 are the lesson itself: '
      + 'open with a core question, a SHORT point-title preview and one warm-up. Write one ## section per point with concrete examples or steps and short paragraphs. Add mistakes or thought questions only where useful; bold key terms, not whole sentences. '
      + 'With 3+ new terms or abbreviations, add ## 核心术语 before the summary (3–8 one-line definitions); otherwise skip it. '
      + 'End with ## 小结: the learner closes the page, answers the core question in their own words and names what remains unclear. External material belongs only in a final ## 参考. No change logs or internal words.',
    parameters: {
      ...textbookParams,
      node: { type: 'string', required: true, description: 'The station id.' },
      text: { type: 'string', required: true, description: 'The 讲义, markdown.' },
    },
    output: jsonOutput(),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const resourceId = resourceOf(args, exec)
      const projectId = projectOf(args.project, exec, resourceId)
      const nodeId = String(args.node)
      const written = unwrap(await service.putNotes({ projectId, resourceId, nodeId, text: String(args.text) }))
      return landed(exec, {
        ...written,
        next: written.notes.revisions === 1
          ? 'Tell the learner in one line that the 讲义 are ready on this station\'s lesson page in the 图书馆 tab (the card in the conversation goes there), then wait — they read first and ask.'
          : 'Tell the learner in one line what changed in the 讲义.',
      }, { view: 'lesson', projectId, resourceId, nodeId }, '这一站的讲义', undefined, undefined, true) as unknown as JsonValue
    },
  })
}
