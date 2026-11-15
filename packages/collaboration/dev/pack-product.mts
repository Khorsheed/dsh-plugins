/** Pack only product artifacts: the private running profiles under lib/ never enter staging. */
import { cp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
const pkg=resolve(import.meta.dirname,'..'), repo=resolve(pkg,'../..'), root=join(pkg,'dev/lib/product-package')
await mkdir(root,{recursive:true})
const source=join(root,'source'); await rm(source,{recursive:true,force:true}); await mkdir(join(source,'lib'),{recursive:true})
for(const name of ['package.json','README.md','README.zh.md','README.i18n.yaml','cordis.patch.yml','src','locale']) await cp(join(pkg,name),join(source,name),{recursive:true})
for(const name of ['index.js','client.js','types']) await cp(join(pkg,'lib',name),join(source,'lib',name),{recursive:true})
const child=spawn('pnpm',['exec','tsx','scripts/pack-dist.ts','--package',source,'--scope','@khorsheed','--version','0.1.0','--family','auto','--out',join(root,'dist')],{cwd:repo,stdio:'inherit'})
if((await once(child,'exit'))[0]!==0) throw Error('Product pack failed')
await rm(source,{recursive:true,force:true})
console.log('Isolated package staged without acceptance credentials or runtime files')
