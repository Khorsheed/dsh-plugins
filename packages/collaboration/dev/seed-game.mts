import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { GameService } from '../../game/src/store.ts'

export async function seedGame(home: string, rpc: (method: string, args: object) => Promise<any>, title: string) {
  const store = new GameService({ get: () => undefined } as any, { stateRoot: join(home, 'state/game') }, {
    writer: async (path, contents) => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, contents) },
  })
  try {
    const path = await mkdtemp(join(home, 'documents', 'game-'))
    const { workspace } = await rpc('workspace/create', { request: { path } })
    const { sessionId } = await rpc('session/create', { request: { workspaceId: workspace.workspaceId } })
    await rpc('session/rename', { request: { sessionId, title } })
    const created = await store.create({ title, pitch: 'Play together', elementTypes: '角色', artStyle: 'pixel' }, { id: sessionId, header: { cwd: path } } as any)
    assert.ok(created.ok)
    const project = created.project, manifestPath = join(project.root, 'game.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.params = [{ key: 'speed', label: '速度', min: 1, max: 9, step: 1, value: 3 }]
    await writeFile(manifestPath, JSON.stringify(manifest))
    // Exercise Game's ordinary check-and-publish path before any invitations exist.
    const source = join(project.root, 'src')
    await mkdir(source, { recursive: true })
    await writeFile(join(project.root, 'index.html'), `<!doctype html><meta charset="utf-8">
<style>body{margin:0;background:#101b30;color:#e3f1fc;font:16px system-ui}header{display:flex;justify-content:space-between;padding:12px 20px}canvas{width:100%;display:block;touch-action:manipulation}small{display:block;padding:6px 20px;color:#c5dbef}</style>
<header><b>捕捉流星</b><span>积分 <output id="score">0</output> · 速度 <output id="speed"></output></span></header>
<canvas width="600" height="230"></canvas><small>流星经过光圈时，点击画面或按空格得分。</small><script type="module" src="src/main.js"></script>`)
    await writeFile(join(source, 'main.js'), `
const canvas = document.querySelector('canvas'), pen = canvas.getContext('2d')
let position = 0, score = 0
function hit() { if (Math.abs(position - 300) < 48) score++; document.querySelector('#score').textContent = score }
function step(dt) {
  const speed = window.dshParams.speed
  position = (position + dt * speed * 55) % 600
  pen.fillStyle = '#14223b'; pen.fillRect(0, 0, 600, 230)
  pen.fillStyle = '#627c9e'
  for (let i = 0; i < 40; i++) pen.fillRect(i * 83 % 600, i * 47 % 230, 2, 2)
  pen.strokeStyle = '#78dab8'; pen.lineWidth = 3; pen.beginPath(); pen.arc(300, 115, 48, 0, 2*Math.PI); pen.stroke()
  pen.fillStyle = '#ffd381'; pen.beginPath(); pen.arc(position, 115, 12, 0, 2*Math.PI); pen.fill()
  document.querySelector('#speed').textContent = speed
}
canvas.onclick = hit
onkeydown = e => { if (e.code === 'Space') hit() }
window.dshGame = { ready:true, step, input(key,down) { if (down && key === 'Space') hit() }, state() {return {position,score}} }
function animate() {step(1/60);requestAnimationFrame(animate)} animate()
`)
    const tests = join(project.root, 'tests')
    await mkdir(tests, { recursive: true })
    await writeFile(join(tests, 'move.test.js'), "test('star moves', () => { const before = game.state().position; step(1); assert(game.state().position !== before) })")
    const outcome = await store.checkTurn({ id: sessionId, header: { cwd: path } } as any, 0, 2)
    assert.ok(outcome.kind === 'pass' && outcome.deployed, JSON.stringify(outcome))

    return { sessionId, workspaceId: workspace.workspaceId, project }
  } finally { await store.dispose() }
}
