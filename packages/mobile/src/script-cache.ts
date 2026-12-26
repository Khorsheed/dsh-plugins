import { BRIDGE_VERSION } from './protocol.ts'

// A classic head script. The Host reads its transport once, before any plugin
// (including Mobile) can run. Only build-generated, hash-named JS can enter it.
export function scriptCacheHead(paths: string[], chunks: Map<string, string>): string {
  const manifest = JSON.stringify([paths, [...chunks]]).replaceAll('<', '\\u003c')
  return String.raw`(()=>{
  if(window.__DSH_MOBILE_SHELL__?.bridgeVersion!==${BRIDGE_VERSION} || window.__DSH_TRANSPORT__?.loadBundle ||
    !window.crypto?.subtle || !window.fetch || !window.URL?.createObjectURL)return
  const [paths,chunks]=${manifest}
  const files=new Map(chunks)
  for(const path of paths)files.set(path,path)
  const active=new Set(files.values())
  const stats={hits:0,downloads:0,invalid:0,unavailable:0}
  window.__dshMobileScriptStats=stats
  // Some private browsing and suspended WebKit stores can reject or stall.
  const optional=task=>new Promise(resolve=>{
    const fail=()=>{stats.unavailable++;resolve(null)}
    const timer=setTimeout(fail,2500)
    Promise.resolve().then(task).then(resolve,fail).finally(()=>clearTimeout(timer))
  })
  const storage=optional(()=>caches.open('dsh-mobile-scripts-v1'))
  const key=path=>new URL('/'+path,location.origin).href
  const valid=async (bytes,path)=>{
    const hash=await crypto.subtle.digest('SHA-256',bytes)
    const hex=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
    return path==='dsh-mobile-static/'+hex+'.js'
  }
  const read=async path=>{
    const cache=await storage
    if(!cache)return
    try{
      const response=await cache.match(key(path))
      if(!response)return
      const bytes=await response.arrayBuffer()
      if(await valid(bytes,path)){stats.hits++;return bytes}
      stats.invalid++
      await cache.delete(key(path))
    }catch{stats.unavailable++}
  }
  // Limit only cold downloads. A slow network slot must never delay a cache hit.
  const waiting=[]
  let running=0
  const download=async path=>{
    if(running>=3)await new Promise(resolve=>waiting.push(resolve))
    else running++
    const abort=new AbortController()
    const timer=setTimeout(()=>abort.abort(),120000)
    try{
      stats.downloads++
      const response=await fetch(key(path),{cache:'force-cache',mode:'same-origin',redirect:'error',signal:abort.signal})
      if(response.status!==200 || !response.headers.get('content-type')?.startsWith('text/javascript'))throw Error('Script unavailable')
      const bytes=await response.arrayBuffer()
      if(!await valid(bytes,path)){stats.invalid++;throw Error('Script digest mismatch')}
      const cache=await storage
      if(cache)void optional(()=>cache.put(key(path),new Response(bytes,{headers:{'content-type':'text/javascript'}})))
      return bytes
    }finally{
      clearTimeout(timer)
      if(waiting.length)waiting.shift()()
      else running--
    }
  }
  const execute=src=>new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.async=true
    script.src=src
    script.onload=()=>{script.remove();resolve()}
    script.onerror=()=>{script.remove();reject(Error('Could not load script'))}
    document.head.append(script)
  })
  const inflight=new Map()
  const load=async (path,url)=>{
    const bytes=await optional(()=>read(path)) ?? await download(path)
    const src=URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}))
    try{await execute(src)}
    catch{await execute(url)}
    finally{URL.revokeObjectURL(src)}
  }
  const loadBundle=url=>{
    const path=files.get(url)
    if(!path)return execute(url)
    if(!inflight.has(path))inflight.set(path,load(path,url).finally(()=>inflight.delete(path)))
    return inflight.get(path)
  }
  window.__DSH_TRANSPORT__={...window.__DSH_TRANSPORT__,loadBundle}
  // This origin's dedicated bucket contains no session or user data.
  void storage.then(async cache=>{
    if(!cache)return
    for(const request of await cache.keys()){
      const url=new URL(request.url)
      if(url.origin===location.origin && !active.has(url.pathname.slice(1)))await cache.delete(request)
    }
  }).catch(()=>{stats.unavailable++})
})()`
}
