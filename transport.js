export const hosted=false

export function openFeed(session,emit,state) {
  const stream=new EventSource('/events?'+new URLSearchParams(session))
  stream.onopen=()=>state('online')
  stream.onerror=()=>state('offline')
  for(const topic of ['board','status','friends']) {
    stream.addEventListener(topic,event=>emit(topic,JSON.parse(event.data)))
  }
  return stream
}

export async function post(path,payload={}) {
  let response
  try {
    response=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
  } catch {throw Error('Cannot reach the local server. Restart ContestPulse.')}
  const data=await response.json()
  if(!response.ok)throw Error(data.error||'Request failed.')
  return data
}
