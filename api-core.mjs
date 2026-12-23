export class FeedError extends Error {
  constructor(message, type = 'delay') {
    super(message)
    this.type = type
  }
}

// Space request starts, including failures. A large board download can overlap
// with the next request, so it cannot stall verdicts for its entire duration.
export function createClient({fetcher = fetch, spacing = 2250, sign, onThrottle, retainBoard = true} = {}) {
  const cache = new Map(), queue = []
  let next = 0, timer
  function dispatch() {
    clearTimeout(timer)
    if (!queue.length) return
    const wait = next - Date.now()
    if (wait > 0) {
      timer = setTimeout(dispatch, wait)
      return
    }
    const urgent = queue.findIndex(job=>job.urgent)
    const index = urgent >= 0 && Date.now()-queue[0].added < 5500 ? urgent : 0
    const [job] = queue.splice(index,1)
    next = Date.now()+spacing
    job.run()
    dispatch()
  }

  async function call(method, params, credentials) {
    const q = credentials ? await sign(credentials) : new URLSearchParams(params)
    let res, json
    try {
      res = await fetcher('https://codeforces.com/api/'+method+'?'+q, {
        credentials:'omit', referrerPolicy:'no-referrer', redirect:'error', signal:AbortSignal.timeout(method==='contest.standings'?35000:15000)
      })
      json = await res.json().catch(()=>null)
    } catch {
      throw new FeedError('Codeforces is unreachable. Check your connection.')
    }
    const comment = String(json?.comment || '')
    if (res.status === 429 || /call limit|too many requests/i.test(comment)) {
      next = Math.max(next,Date.now()+7000)
      onThrottle?.(next)
      throw new FeedError('Codeforces request limit reached. Retrying shortly.')
    }
    if (json?.status !== 'OK') {
      if (credentials) {
        if (/time.*(range|invalid|current|wrong|difference)/i.test(comment)) throw new FeedError('Check your device clock, then reconnect.')
        if (/signature|api.?key|apiSig|not found|invalid key|authenticated|access denied/i.test(comment) || res.status===401)
          throw new FeedError('Codeforces rejected the connection. Check your API key and secret.', 'auth')
        throw new FeedError('Friend sync is temporarily unavailable.')
      }
      if (method==='user.info' && res.status===400) throw new FeedError('Handle not found. Check the spelling.', 'input')
      if (/contest.*not found/i.test(comment)) throw new FeedError('Contest not found. Check the contest ID.', 'input')
      if (method==='contest.standings') throw new FeedError('Public standings unavailable. They may be hidden.')
      throw new FeedError('Codeforces could not return this data. Try again shortly.')
    }
    const maxAge = Number(/max-age=(\d+)/i.exec(res.headers.get('cache-control'))?.[1] || 0)
    return {data:json.result, checked:Date.now(), maxAge}
  }

  function request(method, params={}, ttl=0, urgent=false, credentials=null) {
    const id = credentials ? null : method+JSON.stringify(params)
    const cached = cache.get(id)
    if (cached && cached.expires > Date.now()) return cached.promise
    const item = {expires:Infinity}
    item.promise = new Promise((resolve,reject)=>{
      queue.push({urgent, added:Date.now(), run:async ()=>{
        try {
          const value=await call(method,params,credentials)
          item.expires=value.checked+Math.max(ttl,value.maxAge*1000)
          if(!retainBoard&&method==='contest.standings')cache.delete(id)
          resolve(value)
        } catch (error) {
          if (id) cache.delete(id)
          reject(error)
        }
      }})
      dispatch()
    })
    if (id) {
      cache.set(id,item)
      for(const [k,v] of cache) if(v.expires<=Date.now())cache.delete(k)
    }
    return item.promise
  }

  return {
    async identify(handle) {
      const {data}=await request('user.info',{handles:handle},300000)
      if (!data?.[0]?.handle) throw new FeedError('This handle is unavailable.','input')
      return data[0].handle
    },
    async discover(handle) {
      const {data}=await request('contest.list',{gym:'false'},45000)
      const live=data.filter(c=>!['BEFORE','FINISHED'].includes(c.phase))
      const upcoming=data.filter(c=>c.phase==='BEFORE').sort((a,b)=>a.startTimeSeconds-b.startTimeSeconds).slice(0,3)
      const recent=data.filter(c=>c.phase==='FINISHED').slice(0,8)
      let selected=live.length===1 ? live[0].id : null
      if (live.length>1) {
        const last=await request('user.status',{handle,from:'1',count:'20'},3500).catch(()=>null)
        const match=last?.data.find(s=>s.author.participantType==='CONTESTANT' && live.some(c=>c.id===s.contestId))
        selected=match?.contestId || null
      }
      return {selected, rounds:[...live,...recent,...upcoming].map(({id,name,phase,startTimeSeconds,durationSeconds,type})=>
        ({id,name,phase,startTimeSeconds,durationSeconds,type}))}
    },
    board:id=>request('contest.standings',{contestId:id},60000),
    status:(id,handle,urgent)=>request('contest.status',{contestId:id,handle},1700,urgent),
    friends:credentials=>request('user.friends',{},0,false,credentials)
  }
}

export function attempts(data) {
  const unique = new Map()
  for(const s of data) {
    unique.set(s.id,{
      id:s.id,index:s.problem.index,name:s.problem.name,time:s.creationTimeSeconds,
      elapsed:s.relativeTimeSeconds,language:s.programmingLanguage,verdict:s.verdict||'SUBMITTED',
      test:s.passedTestCount,ms:s.timeConsumedMillis,memory:s.memoryConsumedBytes,
      set:s.testset,type:s.author.participantType,points:s.points
    })
  }
  return [...unique.values()].sort((a,b)=>b.id-a.id)
}

export function snapshot(data,previous,gap) {
  const {contest,problems,rows}=data
  const compare = !gap && !contest.frozen && previous && !previous.contest.frozen && previous.contest.id===contest.id
  const positions=new Map()
  if(compare)for(const r of previous.rows)positions.set(r.names.join(';').toLowerCase(),r.rank)
  return {
    contest, problems:problems.map(({index,name})=>({index,name})),
    rows:rows.map(r=>{
      const names=r.party.members.map(m=>m.handle)
      const before=positions.get(names.join(';').toLowerCase())
      return {rank:r.rank,names,team:r.party.teamName,points:r.points,penalty:r.penalty,
        delta:before==null ? null : before-r.rank}
    })
  }
}
