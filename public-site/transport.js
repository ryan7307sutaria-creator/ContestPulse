import { createClient, FeedError } from './api-core.mjs'
import { createStreams } from './streams.mjs'

export const hosted=true
const slot='contestpulse.next-check'
let next=0

// Only scheduling timestamps go into storage. Never hold a lock through a
// network round trip or sleep, because background tabs may be suspended.
function delayUntil(time) {
  next=Math.max(next,time)
  try {localStorage.setItem(slot,String(next))}catch{}
}
function claim() {
  const now=Date.now()
  try {
    const shared=Number(localStorage.getItem(slot))
    if(shared>now&&shared-now<120000)next=Math.max(shared,next)
  }catch{}
  if(next>now)return next-now
  delayUntil(now+2300)
  return 0
}
async function takeSlot(signal) {
  while(true) {
    signal.throwIfAborted()
    const wait=navigator.locks?await navigator.locks.request(slot,{signal},claim):claim()
    if(!wait)return
    await new Promise(resolve=>setTimeout(resolve,wait))
  }
}
// Keep the tab's submission, authentication and board calls in order even
// when a previous request has to wait for a different tab's time slot.
let waiting=Promise.resolve()
function reserve(signal) {
  const turn=waiting.then(()=>takeSlot(signal))
  waiting=turn.catch(()=>{})
  return turn
}
function createBrowserApi(controller) {
  return createClient({
    sign:signFriends, retainBoard:false, onThrottle:delayUntil,
    async fetcher(url,options) {
      const signal=AbortSignal.any([controller.signal,options.signal])
      await reserve(signal)
      signal.throwIfAborted()
      return fetch(url,{...options,signal,mode:'cors',
        cache:url.includes('/user.friends?')?'no-store':'default'})
    }
  })
}

export async function signFriends({key,secret},time=Math.floor(Date.now()/1000),nonce) {
  if(!globalThis.isSecureContext||!crypto.subtle)
    throw new FeedError('Friend access requires a secure HTTPS connection.')
  const prefix=nonce??String(100000+crypto.getRandomValues(new Uint32Array(1))[0]%900000)
  const params=new URLSearchParams({apiKey:key,onlyOnline:'false',time:String(time)})
  const input=new TextEncoder().encode(prefix+'/user.friends?'+params+'#'+secret)
  try {
    const bytes=await crypto.subtle.digest('SHA-512',input)
    const hex=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
    params.set('apiSig',prefix+hex)
    return params
  } finally {input.fill(0)}
}

// Only public results travel between tabs. One poller per contest and handle.
// On close, the waiting tab takes over the lock and gets a new snapshot.
function publicFeed({id,handle},receive) {
  const controller=new AbortController()
  const signal=controller.signal
  const latest=new Map()
  let channel,leave,release,leader=false
  const room='contestpulse.v1.'+id+'.'+handle.toLowerCase()
  function begin() {
    if(signal.aborted||leader)return
    leader=true
    const subscribe=createStreams(createBrowserApi(controller))
    leave=subscribe(id,handle,(topic,payload)=>{
      if(signal.aborted)return
      latest.set(topic,{...payload,value:payload.value??latest.get(topic)?.value})
      channel?.postMessage({topic,payload})
      receive(topic,payload)
    })
  }
  if(navigator.locks&&globalThis.BroadcastChannel) {
    channel=new BroadcastChannel(room)
    channel.onmessage=({data})=>{
      if(data?.topic==='join'&&leader){
        for(const [topic,payload] of latest)channel.postMessage({topic,payload,to:data.sender})
      }else if(!leader&&(!data?.to||data.to===sender)&&['board','status'].includes(data?.topic)) {
        receive(data.topic,data.payload)
      }
    }
    const sender=crypto.randomUUID()
    channel.postMessage({topic:'join',sender})
    navigator.locks.request(room,{signal},async()=>{
      begin()
      await new Promise(resolve=>{release=resolve})
    }).catch(()=>{if(!signal.aborted)begin()})
  }else begin()
  return ()=>{
    controller.abort()
    leave?.()
    channel?.close()
    release?.()
    latest.clear()
  }
}

const setupApi=createBrowserApi(new AbortController())
let active, account
function clearFriends() {
  if(account){
    clearTimeout(account.timer)
    account.abort.abort()
    account=null
  }
  active?.emit('friends',{connected:false})
}
async function sync(owner,initial=false,manual=false) {
  if(owner!==account||owner.busy)return
  owner.busy=true
  let wait=600000
  try{
    const response=await owner.api.friends(owner.credentials)
    if(owner!==account)return
    if(!Array.isArray(response.data)||!response.data.every(name=>typeof name==='string'))
      throw new FeedError('Unexpected response from Codeforces.')
    owner.last={connected:true,checked:response.checked,names:response.data}
    owner.failures=0
    active?.emit('friends',owner.last)
  }catch(e){
    if(owner!==account)return
    if(initial||e.type==='auth') {
      clearFriends()
      const message=e instanceof FeedError?e.message:'Could not connect friends.'
      if(initial)throw Error(message)
      active?.emit('friends',{connected:false,error:message})
      return
    }
    wait=Math.min(600000,30000*2**owner.failures++)
    active?.emit('friends',{...owner.last,error:'Friend sync delayed. Retrying automatically.'})
    if(manual)throw Error('Refresh failed. Your last list is still available.')
  }finally{
    owner.busy=false
    if(account===owner)owner.timer=setTimeout(()=>sync(owner),wait)
  }
}

export async function post(action,payload={}) {
  if(action==='forget')return clearFriends()
  if(action==='refresh'){
    if(!account)throw Error('Reconnect to update your friend list.')
    if(account.busy)throw Error('A refresh is already in progress.')
    clearTimeout(account.timer)
    return sync(account,false,true)
  }
  const {handle,id}=payload
  if(!/^[\w.-]{1,32}$/.test(handle||''))throw Error('Enter a valid Codeforces handle.')
  if(action==='resolve') {
    const canonical=await setupApi.identify(handle)
    if(id)return {handle:canonical,selected:id}
    return {handle:canonical,...await setupApi.discover(canonical)}
  }
  if(action==='connect'&&active?.session.handle===handle){
    const {key,secret}=payload
    if(![key,secret].every(v=>typeof v==='string'&&/^[\w-]{6,128}$/.test(v)))
      throw Error('Enter a valid API key and secret.')
    clearFriends()
    const abort=new AbortController()
    account={handle,contest:payload.contest,credentials:{key,secret},abort,
      api:createBrowserApi(abort),failures:0}
    return sync(account,true)
  }
  throw Error('Select a contest before connecting.')
}

export function openFeed(session,emit,state) {
  let stop,last=Date.now()
  const listeners=new AbortController()
  const options={signal:listeners.signal}
  const feed=active={session,emit}
  const offline=()=>{
    stop?.()
    stop=null
    state('offline')
  }
  function resume() {
    if(!navigator.onLine)return offline()
    stop?.()
    state('opening')
    last=Date.now()
    stop=publicFeed(session,(topic,data)=>{
      last=Date.now()
      state('online')
      emit(topic,data)
    })
  }
  addEventListener('offline',offline,options)
  addEventListener('online',resume,options)
  addEventListener('pagehide',()=>{offline();clearFriends()},options)
  addEventListener('pageshow',e=>{if(e.persisted)resume()},options)
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&Date.now()-last>30000)resume()
  },options)
  resume()
  if(account&&account.handle!==session.handle)clearFriends()
  emit('friends',account?.last||{connected:false})
  if(account&&account.contest!==session.id) {
    clearTimeout(account.timer)
    account.contest=session.id
    sync(account)
  }
  return {close(){
    stop?.()
    listeners.abort()
    if(active===feed)active=null
  }}
}
