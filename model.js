export function category(s) {
  if(!s||!s.verdict||['TESTING','SUBMITTED'].includes(s.verdict))return 'wait'
  if(s.verdict==='OK')return 'pass'
  return s.verdict==='PARTIAL'?'partial':'fail'
}

const labels={
  SUBMITTED:'Queued',TESTING:'Testing',WRONG_ANSWER:'Wrong answer',
  TIME_LIMIT_EXCEEDED:'Time limit',MEMORY_LIMIT_EXCEEDED:'Memory limit',
  COMPILATION_ERROR:'Compile error',RUNTIME_ERROR:'Runtime error',
  PARTIAL:'Partial',CHALLENGED:'Challenged',SKIPPED:'Skipped',REJECTED:'Rejected'
}
export function verdict(s) {
  if(s.verdict==='OK')return s.set==='PRETESTS'?'Pretests passed':s.set==='SAMPLES'?'Samples passed':'Accepted'
  return labels[s.verdict] || (s.verdict||'Queued').replaceAll('_',' ').toLowerCase()
}

export function result(list) {
  const best=list.find(s=>s.verdict==='OK'&&!['PRETESTS','SAMPLES'].includes(s.set))||
    list.find(s=>s.verdict==='OK'&&s.set==='PRETESTS')||
    list.find(s=>s.verdict==='PARTIAL')||list[0]
  const extra=best&&best!==list[0]&&category(list[0])==='wait'
  return {best,extra}
}

export function parseId(raw) {
  return raw.trim().match(/^(?:(?:https?:\/\/)?(?:www\.)?codeforces\.com\/(?:contest|problemset\/problem)\/)?([1-9]\d{0,7})(?:[/?#].*)?$/i)?.[1]
}
export const matches=(row,name)=>row.names.some(n=>n.toLowerCase()===name.toLowerCase())

export function groupFor(rows,handle,friends) {
  const missing=new Set(friends.map(f=>f.toLowerCase()))
  const group=[]
  let rank,position
  for(const row of rows) {
    const friend=row.names.some(n=>missing.has(n.toLowerCase()))
    if(!friend&&!matches(row,handle))continue
    row.names.forEach(n=>missing.delete(n.toLowerCase()))
    if(row.rank!==rank) {
      position=group.length+1
      rank=row.rank
    }
    group.push({...row,position})
  }
  return {group,unranked:friends.filter(f=>missing.has(f.toLowerCase()))}
}

export function clock(t) {
  const s=Math.max(0,Math.floor(t))
  return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(x=>String(x).padStart(2,'0')).join(':')
}
