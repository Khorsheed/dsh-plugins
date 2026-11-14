import { spawn, execFileSync } from 'node:child_process'
import { readFile, open } from 'node:fs/promises'
import { resolve, join } from 'node:path'
const target = process.argv.includes('--target')
const pkg = resolve(import.meta.dirname, '..'), root = join(pkg, target ? 'lib/development-target' : 'lib/development')
const runtime = JSON.parse(await readFile(join(root, 'runtime.json'), 'utf8'))
const command = execFileSync('ps', ['-p', String(runtime.pid), '-o', 'command='], { encoding: 'utf8' })
if (!command.includes('--profile collaboration-dev') || !command.includes('--port ' + (target ? '4297' : '4296'))) throw Error('Refusing to stop a process outside this isolated development profile')
process.kill(runtime.pid, 'SIGTERM')
await new Promise(resolve => setTimeout(resolve, 1000))
const log = await open(join(root, 'launcher.log'), 'a', 0o600)
const child = spawn('pnpm', ['dev'], { cwd: pkg, env: { ...process.env, ...(target ? { COLLABORATION_DEV_TARGET: '1' } : {}) }, detached: true, stdio: ['ignore', log.fd, log.fd] })
child.unref(); await log.close()
for (let i = 0; i < 60; i++) {
  await new Promise(resolve => setTimeout(resolve, 500))
  const next = JSON.parse(await readFile(join(root, 'runtime.json'), 'utf8'))
  if (next.pid !== runtime.pid) { console.log(`Isolated ${target ? 'target' : 'entry'} ready`); process.exit(0) }
}
throw Error('Development restart did not become ready; inspect its private launcher.log')
