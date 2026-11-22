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
      'Write or rewrite a station\'s 讲义 (markdown, math in $…$), for THIS learner, when they start the station. The 讲义 are the lesson itself — the learner learns from them without leaving the page, whatever the textbook: '
      + 'open with one core question, a SHORT preview of the point titles without repeating their explanations, and one warm-up question. '
      + 'Then one ## section per knowledge point, headed by its title: explain plainly through a concrete example or steps, in short paragraphs of 2–4 sentences; add a common mistake or thought question only where useful, and bold key terms rather than whole sentences. '
      + 'When the lesson introduces at least 3 new terms or abbreviations, add ## 核心术语 before the summary with 3–8 one-line learner-friendly definitions; otherwise skip it. '
      + 'End with ## 小结: ask the learner to close the page and answer the opening core question in their own words, then name what remains unclear. Outside material (a manual page, a video, the learner\'s book pages) goes only in a final ## 参考 section, never as the lesson. No change logs or internal words.',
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
      }, { view: 'lesson', projectId, resourceId, nodeId }, '这一站的讲义') as unknown as JsonValue
    },
  })
}
