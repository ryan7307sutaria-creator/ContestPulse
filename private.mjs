import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { FeedError } from './codeforces.mjs'

// Static commands only. Pass data via stdin, never through arguments or environment.
export function protect(value, decrypt=false) {
  if(process.platform!=='win32') throw new FeedError('Remembering a connection requires Windows.')
  const command = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$result=[Security.Cryptography.ProtectedData]::'+(decrypt?'Unprotect':'Protect')+
      '($inputBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))'
  ].join(';')
  return new Promise((resolve,reject)=>{
    const ps=spawn(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoLogo','-NoProfile','-NonInteractive','-Command',command],
      {windowsHide:true,stdio:['pipe','pipe','ignore']})
    const fail=()=>reject(new FeedError('Windows could not protect this connection. Try session-only mode.'))
    const output=[]
    ps.stdout.on('data',chunk=>output.push(chunk))
    ps.stdin.on('error',fail)
    ps.on('error',fail)
    ps.on('close',code=>{
      if(code!==0||!output.length)return fail()
      resolve(Buffer.from(Buffer.concat(output).toString().trim(),'base64'))
    })
    ps.stdin.end(Buffer.from(value).toString('base64'))
  })
}

export const sessionId=req=>/(?:^|; *)grid_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1]
export const cookie=(id,keep)=>'grid_session='+(id||'')+'; Path=/; HttpOnly; SameSite=Strict'+
  (id?(keep?'; Max-Age=31536000':''):'; Max-Age=0')

export function createPrivate(api, folder=join(process.env.LOCALAPPDATA||'.','ContestPulse','sessions')) {
  const sessions=new Map()
  const restores=new Map()
  const file=id=>join(folder,createHash('sha256').update(id).digest('hex')+'.bin')
  function init(id,auth) {
    const s={auth,clients:new Set(),active:true}
    sessions.set(id,s)
    return s
  }
  async function unlock(id) {
    try {
      const blob=await readFile(file(id))
      const data=JSON.parse((await protect(blob,true)).toString())
      return sessions.get(id)||init(id,data)
    } catch(error) {
      if(error.code!=='ENOENT')throw new FeedError('Unable to unlock saved friends. Please reconnect.')
    }
  }
  function restore(id) {
    if(!id)return
    if(sessions.has(id))return sessions.get(id)
    if(!restores.has(id))restores.set(id,unlock(id).finally(()=>restores.delete(id)))
    return restores.get(id)
  }
  function send(s,payload) {
    s.last=payload
    for(const emit of s.clients)emit('friends',payload)
  }
  async function forget(id,message) {
    if(!id)return
    if(restores.has(id))await restores.get(id).catch(()=>{})
    const s=sessions.get(id)
    if(s) {
      clearTimeout(s.timer)
      clearTimeout(s.expiry)
      s.active=false
      s.auth=null
      send(s,{connected:false,error:message})
      s.clients.clear()
      sessions.delete(id)
    }
    try {await unlink(file(id))} catch(e) {
      if(e.code!=='ENOENT')throw new FeedError('Unable to remove the saved connection. Revoke the key in Codeforces settings.')
    }
  }
  function schedule(id,s,delay) {
    clearTimeout(s.timer)
    if(!s.active||!s.clients.size)return
    s.timer=setTimeout(()=>sync(id,s),delay)
    s.timer.unref()
  }
  async function sync(id,s) {
    if(s.busy||!s.active||!s.clients.size)return
    s.busy=true
    let delay=600000
    try {
      const {data,checked}=await api.friends(s.auth)
      if(!s.active)return
      s.failures=0
      send(s,{connected:true,names:data,checked,remember:s.auth.remember})
    } catch(e) {
      if(!s.active)return
      if(e.type==='auth') {
        await forget(id,e.message).catch(()=>{})
        return
      }
      delay=Math.min(600000,30000*2**(s.failures||0))
      s.failures=(s.failures||0)+1
      send(s,{...s.last,connected:true,error:'Friend sync delayed. Retrying automatically.'})
    } finally {
      s.busy=false
      schedule(id,s,delay)
    }
  }
  return {
    forget,
    async connect(oldId,{key,secret,handle,remember,contest}) {
      if(![key,secret].every(v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{6,128}$/.test(v)))
        throw new FeedError('Enter a valid API key and secret.','input')
      const id=randomBytes(32).toString('hex')
      const auth={key,secret,handle,remember:remember===true}
      const {data,checked}=await api.friends(auth)
      if(auth.remember) {
        const blob=await protect(JSON.stringify(auth))
        await mkdir(folder,{recursive:true})
        await writeFile(file(id),blob,{flag:'wx'})
      }
      await forget(oldId)
      const s=init(id,auth)
      s.contest=contest
      s.last={connected:true,names:data,checked,remember:auth.remember}
      return id
    },
    async watch(id,handle,contest,emit) {
      const s=await restore(id)
      if(!s||!s.active||s.auth.handle.toLowerCase()!==handle.toLowerCase()) {
        emit('friends',{connected:false,other:!!s})
        return ()=>{}
      }
      s.clients.add(emit)
      clearTimeout(s.expiry)
      emit('friends',s.last||{connected:true,loading:true})
      const wait=(s.last?.checked||0)+600000-Date.now()
      if(s.contest!==contest||wait<=0)sync(id,s)
      else if(!s.busy)schedule(id,s,wait)
      s.contest=contest
      return ()=>{
        s.clients.delete(emit)
        if(!s.clients.size&&s.active){
          clearTimeout(s.timer)
          // Drop credentials from memory when the dashboard has been idle.
          s.expiry=setTimeout(()=>{
            s.active=false
            s.auth=null
            sessions.delete(id)
          },s.auth.remember?60000:1800000)
          s.expiry.unref()
        }
      }
    }
  }
}
