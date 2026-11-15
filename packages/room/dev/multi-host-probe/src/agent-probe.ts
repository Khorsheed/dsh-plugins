import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

/** Generated fixture: the real Agent changes game behavior; the test stays immutable. */
export const gameFixture = `<!doctype html><meta charset="utf-8"><canvas id="game" width="480" height="240"></canvas><script>
const canvas = document.querySelector('canvas');
const paint = canvas.getContext('2d');
const gameState = { color: '#60dab5', score: 0 };
function draw() { paint.fillStyle = '#102c35'; paint.fillRect(0, 0, 480, 240); paint.fillStyle = gameState.color; paint.fillRect(210, 90, 60, 60); paint.fillText(String(gameState.score), 20, 30); }
window.dshGame = { ready: true, step() { draw() }, input(action) {}, state() { return { ...gameState } } };
draw();
</script>`

const checkFixture = `import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const paint = { fillStyle: '', fillRect() {}, fillText() {} };
const context = { window: {}, document: { querySelector() { return { getContext() { return paint } } } }, console };
for (const match of html.matchAll(/<script[^>]*>([\\s\\S]*?)<\\/script>/g)) runInNewContext(match[1], context);
const game = context.window.dshGame;
assert.equal(game.ready, true);
assert.equal(game.state().color, '#3b82f6');
assert.equal(game.state().score, 0);
if (process.argv[2] === 'score') { game.input('score'); assert.equal(game.state().score, 1); game.input('score'); assert.equal(game.state().score, 2); assert.equal(game.state().color, '#3b82f6'); }
console.log('GAME_CHECK_PASS ' + process.argv[2]);
`

export async function installAgentProbe(ctx: any, session: any, project: any, changed: () => void, provider: string, memberCwd: string = project.root) {
  await writeFile(join(project.root, 'index.html'), gameFixture)
  await writeFile(join(project.root, 'check-game.mjs'), checkFixture)
  await writeFile(join(project.root, 'AGENTS.md'), '# Acceptance fixture\nOnly edit index.html and game.json in this directory. Do not edit check-game.mjs or AGENTS.md. Do not run git commands, delegate, access credentials, inspect parent directories, or change other files. Run the requested local check and return its result.\n')
  const deadline = Date.now() + 30_000
  while (!ctx.get('localAgent')?.roster().some((row: any) => row.name === provider)) {
    if (Date.now() > deadline) throw new Error('Agent provider did not register')
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const delegationProvider = (await ctx.get('localAgent').statusOf(provider)).delegationProvider
  const invited = await ctx.room.invite({ sessionId: session.id, provider: delegationProvider, name: 'Builder', cwd: memberCwd,
    instructions: `The game project is ${project.root}. Change directory there before editing files or running checks; this may be a subdirectory of your workspace cwd. Work only in that project and follow its AGENTS.md. Complete each human request separately, keep previous changes, and run the requested check. Never delegate or send messages to other agents. Do not edit the check script.` })
  if (!invited.ok) throw new Error(`Agent invitation failed: ${JSON.stringify(invited)}`)
  const state = await ctx.room.getState({ sessionId: session.id })
  const targetId = state.value.members.find((member: any) => member.name === 'Builder').id
  return observeAgentProbe(ctx, session, project, changed, targetId)
}

/** Reattach diagnostics after restart without reseeding files or inviting another member. */
export function observeAgentProbe(ctx: any, session: any, project: any, changed: () => void, targetId: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  ctx.on('session/event', (_session: any, event: any) => {
    // Isolated host has this one Room and its child. Coalesce token bursts;
    // no parallel scheduler or synthetic execution events are introduced.
    if (!['room/run-state', 'room/speech', 'room/dispatch', 'tool/call', 'tool/result', 'assistant/message', 'local-agent/execution', 'turn/start', 'turn/end'].includes(event.type)) return
    if (timer === undefined) timer = setTimeout(() => { timer = undefined; changed() }, 50)
  })
  ctx.effect(() => () => { clearTimeout(timer) }, 'agent-probe-notifications')
  return {
    targetId,
    async snapshot() {
      const result = await ctx.room.getState({ sessionId: session.id })
      if (!result.ok) return result
      const member = result.value.members.find((member: any) => member.id === targetId)
      const child = member.childSessionId && ctx.sessions.get(member.childSessionId)
      const events = child?.snapshotEvents() ?? []
      const toolEvents = events.filter((event: any) => ['tool/call', 'tool/result'].includes(event.type)).map((event: any) => ({ seq: event.seq, type: event.type, name: event.data.name ?? event.data.call?.name ?? event.data.toolCall?.name ?? 'tool' }))
      const roomEvents = session.snapshotEvents()
      const speeches = roomEvents.filter((event: any) => event.type === 'room/speech').map((event: any) => event.data)
      const dispatches = roomEvents.filter((event: any) => event.type === 'room/dispatch').map((event: any) => ({ seq: event.seq, id: event.data.id, targetIds: event.data.targetIds, userMessage: event.data.userMessage }))
      const files: Record<string, string> = {}
      for (const name of ['index.html', 'game.json', 'check-game.mjs']) files[name] = await readFile(join(project.root, name), 'utf8')
      return { ok: true, member, executions: result.value.executions, runs: result.value.runs, speeches, dispatches, toolEvents,
        childSessionId: child?.id, eventTypes: [...new Set(events.map((event: any) => event.type))],
        authors: roomEvents.filter((event: any) => event.type === 'user/message').map((event: any) => event.data.source),
        childAuthors: events.filter((event: any) => event.type === 'user/message').map((event: any) => event.data.source),
        projectId: project.id, files, checkHash: createHash('sha256').update(files['check-game.mjs']!).digest('hex') }
    },
  }
}
