import { attempts,snapshot } from './api-core.mjs'

// One room per handle/contest. createApi also merges board requests across rooms.
export function createStreams(api) {
  const rooms=new Map()
  return function subscribe(id,handle,emit) {
    const key=id+'/'+handle.toLowerCase()
    let room=rooms.get(key)
    if(!room) {
      room=makeRoom(api,id,handle)
      rooms.set(key,room)
    }
    room.join(emit)
    return ()=>{
      room.leave(emit)
      if(!room.size)rooms.delete(key)
    }
  }
}

function makeRoom(api,id,handle) {
  const clients=new Set()
  const board={},status={}
  let closed=false,finalAt=0
  const send=(topic,payload)=>{for(const emit of clients)emit(topic,payload)}
  function run(feed,fn,wait) {
    clearTimeout(feed.timer)
    if(closed||feed.busy)return
    feed.timer=setTimeout(fn,Math.max(0,wait))
    feed.timer.unref?.()
  }
  function fail(topic,feed,e,fn) {
    feed.error=e.type?e.message:'Connection interrupted. Retrying.'
    send(topic,{error:feed.error,checked:feed.checked})
    feed.failures=(feed.failures||0)+1
    run(feed,fn,e.type==='input'?60000:Math.min(120000,5000*2**feed.failures))
  }
  function update(topic,feed,value,checked) {
    const serialized=JSON.stringify(value)
    const changed=serialized!==feed.serialized
    Object.assign(feed,{value,serialized,checked,error:null,failures:0})
    send(topic,{checked,error:null,value:changed?value:undefined})
  }
  function pending() {
    return status.value?.some(s=>s.verdict==='TESTING'||s.verdict==='SUBMITTED')
  }
  async function pollStatus() {
    if(closed||status.busy)return
    status.busy=true
    const start=Date.now()
    try {
      const {data,checked}=await api.status(id,handle,pending())
      if(closed)return
      update('status',status,attempts(data),checked)
      status.busy=false
      if(finalAt&&checked>=finalAt&&!pending())return
      const startTime=board.value?.contest.startTimeSeconds*1000
      let cadence=pending()?2750:5000
      if(startTime>Date.now())cadence=Math.max(cadence,Math.min(120000,startTime-Date.now()))
      run(status,pollStatus,cadence-(Date.now()-start))
    } catch(e) {
      status.busy=false
      if(!closed)fail('status',status,e,pollStatus)
    }
  }
  async function pollBoard() {
    if(closed||board.busy)return
    board.busy=true
    try {
      const {data,checked,maxAge}=await api.board(id)
      if(closed)return
      const value=snapshot(data,board.value,!!board.error)
      update('board',board,value,checked)
      board.busy=false
      if(value.contest.phase==='FINISHED'&&!value.contest.frozen) {
        finalAt=checked
        if(!status.busy&&(!status.checked||status.checked<finalAt))run(status,pollStatus,1800)
        return
      }
      run(board,pollBoard,Math.max(60000,maxAge*1000)-(Date.now()-checked)+100)
    } catch(e) {
      board.busy=false
      if(!closed)fail('board',board,e,pollBoard)
    }
  }
  return {
    get size(){return clients.size},
    join(emit) {
      clients.add(emit)
      for(const [topic,feed] of [['board',board],['status',status]]) {
        if(feed.value||feed.error)emit(topic,{checked:feed.checked,value:feed.value,error:feed.error})
      }
      if(clients.size===1){pollStatus();pollBoard()}
    },
    leave(emit) {
      clients.delete(emit)
      if(!clients.size) {
        closed=true
        clearTimeout(status.timer)
        clearTimeout(board.timer)
      }
    }
  }
}
