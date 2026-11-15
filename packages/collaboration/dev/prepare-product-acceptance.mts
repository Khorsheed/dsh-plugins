/** Leave clean, ordinary and Room examples after internal destructive permission probes. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const root=new URL('../lib/product-acceptance/',import.meta.url), runtime=JSON.parse(await readFile(new URL('runtime.json',root),'utf8'))
const target=runtime.processes.target
const rpc=async(method:string,args:object)=>{
 const response=await fetch(target.origin+'/api/'+method,{method:'POST',headers:{cookie:target.cookie,'content-type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:crypto.randomUUID(),method,payload:{args}})})
 const result=(await response.json()).result; if(!result.ok) throw Error(method+': '+result.error.message); return result.value
}
async function createRoom(workspaces:any[]) {
 const room=await rpc('session/create',{request:{workspaceId:workspaces[0].workspaceId,agentPreset:'collaboration-acceptance'}})
 await rpc('session/rename',{request:{sessionId:room.sessionId,title:'一起开发 · 计分小游戏'}})
 const invited=await rpc('room/invite',{request:{sessionId:room.sessionId,provider:'kimi-cli',name:'Builder',role:'游戏开发',inheritPreset:true,instructions:'你与 Alice 和 Bob 在同一个项目协作。只修改当前项目目录内用户明确要求修改的文件。先读取现有文件，保留另一位成员已有的修改。使用中文。',firstTask:'不要调用工具或修改文件。用一句中文告诉 Alice 和 Bob，你已经准备好一起开发计分小游戏。'}})
 assert.equal(invited.ok,true)
 return room.sessionId
}
let previous:any
try{previous=JSON.parse(await readFile(new URL('acceptance-fixture.json',root),'utf8'))}catch{}
if(!previous){
 const directories=['共同开发','创作草稿','管理员私有'], workspaces:any[]=[]
 for(const title of directories){const path=join(target.home,'documents',title);await mkdir(path,{recursive:true});const row=await rpc('workspace/create',{request:{path}});await rpc('workspace/rename',{request:{workspaceId:row.workspace.workspaceId,title}});workspaces.push(row.workspace)}
 const gameRoot=workspaces[0].path
 await writeFile(join(gameRoot,'game.json'),JSON.stringify({title:'一起开发的计分游戏',color:'#60dab5',score:0},null,2))
 await writeFile(join(gameRoot,'index.html'),'<!doctype html><meta charset="utf-8"><title>共同开发 · 点击计分</title><style>body{font:20px system-ui;display:grid;place-items:center;height:90vh;background:#f5f7fa}button{padding:24px;border:0;border-radius:20px;background:#60dab5;color:#102020;font:inherit}</style><button id="score">分数：0</button><script>let score=0;document.querySelector("button").onclick=()=>{document.querySelector("button").textContent="分数："+(++score)}</script>')
 const ordinary=await rpc('session/create',{request:{workspaceId:workspaces[1].workspaceId,agentPreset:'collaboration-acceptance'}})
 await rpc('session/rename',{request:{sessionId:ordinary.sessionId,title:'普通会话 · 从这里开始'}})
 const roomId=await createRoom(workspaces)
 previous={workspaces,ordinary:ordinary.sessionId,room:roomId,gameRoot}
 await writeFile(new URL('acceptance-fixture.json',root),JSON.stringify(previous),{mode:0o600})
}
if(process.env.COLLABORATION_RESET_ROOM==='1') {
 await rpc('workspace/archiveSession',{request:{sessionId:previous.room}})
 previous.room=await createRoom(previous.workspaces);delete previous.child
 await writeFile(join(previous.gameRoot,'game.json'),JSON.stringify({title:'一起开发的计分游戏',color:'#60dab5',score:0},null,2))
 await writeFile(new URL('acceptance-fixture.json',root),JSON.stringify(previous),{mode:0o600})
}
let state=await rpc('collaborationMembers/state',{})
for(const member of state.members){
 const permissions=['sessions.read','sessions.write','sessions.create','workspaces.read',...(member.account.subjectId==='alice'?['plugins.read','settings.read','settings.write','credentials.read','credentials.write','members.read']:[])]
 const grant={permissions,workspaces:previous.workspaces.slice(0,2).map((w:any)=>w.workspaceId),sessions:[],settings:member.account.subjectId==='alice'?['ui-theme']:[],credentials:member.account.subjectId==='alice'?['DEEPSEEK_API_KEY']:[]}
 state=await rpc('collaborationMembers/update',{request:{action:'put',revision:state.revision,account:member.account,name:member.name,expiresAt:null,grant}})
}
const deadline=Date.now()+120000
while(Date.now()<deadline){const room=await rpc('room/getState',{request:{sessionId:previous.room}});const member=room.value?.members.find((m:any)=>m.name==='Builder');if(member?.childSessionId){previous.child=member.childSessionId; if(!room.value.executions.some((e:any)=>['queued','running','starting'].includes(e.state)))break}await new Promise(r=>setTimeout(r,1000))}
assert.ok(previous.child);await writeFile(new URL('acceptance-fixture.json',root),JSON.stringify(previous),{mode:0o600})
console.log('Clean acceptance: two shared workspaces, one private workspace, ordinary Session and persistent Kimi Room ready')
