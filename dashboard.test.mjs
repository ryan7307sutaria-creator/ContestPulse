import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { createApi, attempts, snapshot, friendQuery, FeedError } from './codeforces.mjs'
import { groupFor, parseId, result, verdict } from './model.js'
import { createPrivate } from './private.mjs'
import { dashboard } from './server.mjs'
import { createStreams } from './streams.mjs'

test('signed method follows the published example format with dummy credentials',()=>{
  const params=friendQuery({key:'xxx',secret:'yyy'},1234567890,'123456')
  const sample='123456/user.friends?apiKey=xxx&onlyOnline=false&time=1234567890#yyy'
  assert.equal(params.get('apiSig'),'123456'+createHash('sha512').update(sample).digest('hex'))
  assert.equal(params.get('onlyOnline'),'false')
  assert(!params.toString().includes('yyy'))
})
test('valid contest links, no URL forwarding',()=>{
  assert.equal(parseId('2304'),'2304')
  assert.equal(parseId('https://codeforces.com/contest/2304/problem/G1'),'2304')
  assert.equal(parseId('https://foreign.invalid/contest/123'),undefined)
})
test('duplicate submission IDs, split problems, provisional passes and rejudges',()=>{
  const base={problem:{index:'F1'},author:{participantType:'CONTESTANT'}}
  const data=attempts([{...base,id:2,verdict:'TESTING'},{...base,id:1,verdict:'OK',testset:'PRETESTS'},{...base,id:2}])
  assert.equal(data.length,2)
  assert.equal(data[0].index,'F1')
  assert.equal(verdict(result(data).best),'Pretests passed')
  assert.equal(result(data).extra,true)
  data[1].verdict='WRONG_ANSWER'
  assert.equal(verdict(result(data).best),'Queued')
  assert.equal(result([]).best,undefined)
  assert.equal(result([{verdict:'PARTIAL'}]).best.verdict,'PARTIAL')
})
test('ties, team membership, changed friends, freezes, positive movement and gaps',()=>{
  const input=(rank,frozen=false)=>({contest:{id:1,frozen},problems:[],rows:[
    {rank:1,party:{members:[{handle:'X'},{handle:'Y'}],teamName:'Squad'}},
    {rank:1,party:{members:[{handle:'Z'}]}},
    {rank,party:{members:[{handle:'Me'}]}}
  ]})
  const before=snapshot(input(8))
  const after=snapshot(input(3),before)
  assert.equal(after.rows[2].delta,5)
  const friends=groupFor(after.rows,'me',['x','y','Z','nobody'])
  assert.deepEqual(friends.group.map(r=>r.position),[1,1,3])
  assert.deepEqual(friends.unranked,['nobody'])
  assert.deepEqual(groupFor(after.rows,'me',['Z']).group.map(r=>r.position),[1,2])
  const frozen=snapshot(input(7,true),after)
  assert.equal(frozen.rows[2].delta,null)
  assert.equal(snapshot(input(5),frozen).rows[2].delta,null)
  assert.equal(snapshot(input(5),after,true).rows[2].delta,null)
})
test('scheduler deduplicates lookups, spaces calls and resolves overlapping rounds',async()=>{
  const calls=[]
  const api=createApi(async url=>{
    const method=new URL(url).pathname.slice(5)
    calls.push({method,at:Date.now(),params:[...new URL(url).searchParams.keys()]})
    const data={
      'contest.standings':{},
      'contest.list':[{id:1,phase:'CODING'},{id:2,phase:'CODING'}],
      'user.status':[{contestId:1,author:{participantType:'PRACTICE'}},{contestId:2,author:{participantType:'CONTESTANT'}}]
    }
    return Response.json({status:'OK',result:data[method]})
  },35)
  const [a,b,c]=await Promise.all([api.board('1'),api.board('1'),api.discover('me')])
  assert.equal(a,b)
  assert.equal(c.selected,2)
  assert.equal(calls.length,3)
  assert.deepEqual(calls[0].params,['contestId'])
  for(let i=1;i<calls.length;i++)assert(calls[i].at-calls[i-1].at>=30)
})
test('a slow standings response does not block concurrent verdicts',async()=>{
  let release
  const wait=new Promise(resolve=>release=resolve)
  const api=createApi(async url=>{
    if(url.includes('standings'))await wait
    return Response.json({status:'OK',result:[]})
  },5)
  const board=api.board('90')
  await api.status('90','contestant')
  release()
  await board
})
test('separate sessions, friend refresh, a revoked key and error redaction',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'grid-test-'))
  let hits=0
  const service=createPrivate({friends:async()=>{
    hits++
    if(hits===3)throw new FeedError('Revoked','auth')
    return {checked:Date.now(),data:['friend'+hits]}
  }},folder)
  const id=await service.connect(null,{key:'dummykey',secret:'dummysecret',handle:'me',contest:'1'})
  const received=[]
  const emit=(_,e)=>received.push(e)
  await service.watch(id,'other','1',emit)
  assert.deepEqual(received.pop(),{connected:false,other:true})
  const leave=await service.watch(id,'me','1',emit)
  assert.deepEqual(received.at(-1).names,['friend1'])
  leave()
  const leave2=await service.watch(id,'me','2',emit)
  await delay(2)
  assert.deepEqual(received.at(-1).names,['friend2'])
  leave2()
  await service.watch(id,'me','3',emit)
  await delay(2)
  assert.equal(received.at(-1).connected,false)
  assert(!JSON.stringify(received).includes('dummy'))
  const api=createApi(async()=>Response.json({status:'FAILED',comment:'Invalid apiKey dummykey'},{status:400}))
  await assert.rejects(api.friends({key:'dummykey',secret:'dummysecret'}),e=>e.type==='auth'&&!e.message.includes('dummy'))
})
test('remembered friends survive a restart with Windows protection and disconnect removes the file',
  {skip:process.platform!=='win32'},async()=>{
    const folder=await mkdtemp(join(tmpdir(),'grid-storage-'))
    const api={friends:async auth=>{
      assert.equal(auth.secret,'never-real-secret')
      return {data:['alice'],checked:Date.now()}
    }}
    const account={handle:'me',key:'dummykey',secret:'never-real-secret',contest:'30',remember:true}
    const first=createPrivate(api,folder)
    const id=await first.connect(null,account)
    const files=await readdir(folder)
    assert.equal(files.length,1)
    assert(!(await readFile(join(folder,files[0]))).includes(account.secret))
    const second=createPrivate(api,folder)
    let response
    const close=await second.watch(id,'me','30',(_,e)=>response=e)
    await delay(10)
    assert.deepEqual(response.names,['alice'])
    await second.forget(id)
    close()
    assert.deepEqual(await readdir(folder),[])
  })
test('old streams cannot publish after last subscriber disconnects',async()=>{
  let end
  const wait=new Promise(r=>end=r)
  const stream=createStreams({board:()=>wait,status:()=>wait})
  const messages=[]
  const leave=stream('1','me',topic=>messages.push(topic))
  leave()
  end({checked:Date.now(),data:[]})
  await delay(5)
  assert.deepEqual(messages,[])
})
test('loopback server denies foreign origins, cross-site streams and private files',async()=>{
  const s=dashboard()
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
  const url='http://127.0.0.1:'+s.address().port
  try{
    assert.equal((await fetch(url+'/events?id=1&handle=me',{headers:{origin:'https://example.org'}})).status,403)
    assert.equal((await fetch(url+'/api/forget',{method:'POST',headers:{origin:'https://example.org','Content-Type':'application/json'}})).status,403)
    assert.equal((await fetch(url+'/private.mjs')).status,404)
  }finally{s.closeAllConnections();s.close()}
})
