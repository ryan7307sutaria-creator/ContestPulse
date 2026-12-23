const assert=require('node:assert/strict')
const {test}=require('node:test')
const {once}=require('node:events')
const {chromium}=require('playwright')
const {createHash}=require('node:crypto')
const {readFile,readdir}=require('node:fs/promises')
const {execFileSync}=require('node:child_process')

test('deployable ZIP contains the tested public files and nothing else',async()=>{
  const names=['index.html','app.js','model.js','api-core.js','transport.js','streams.js','style.css','racer.svg','icon.svg','_headers'].sort()
  assert.deepEqual((await readdir('dist')).sort(),names)
  const zip='ContestPulse-public.zip'
  const list=process.platform==='win32'?['tar.exe','-tf',zip]:['unzip','-Z1',zip]
  assert.deepEqual(execFileSync(list[0],list.slice(1),{encoding:'utf8'}).trim().split(/\r?\n/).sort(),names)
  for(const name of names){
    const file=await readFile('dist/'+name)
    const data=process.platform==='win32'?execFileSync('tar.exe',['-xOf',zip,name]):execFileSync('unzip',['-p',zip,name])
    assert(file.equals(data),'Unmatched asset '+name)
    assert.doesNotMatch(file.toString(),/new EventSource|\/api\/connect|\/api\/forget|\/api\/resolve|Windows encryption|node:crypto/)
  }
})

test('two visitors, duplicate tabs, private signing and recovery', {timeout:65000},async()=>{
  const {preview}=await import('./preview.mjs')
  const server=await preview()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const site='http://127.0.0.1:'+server.address().port
  const assets=[],exceptions=[]
  server.on('request',r=>assets.push(r.method+' '+r.url))
  const browser=await chromium.launch({channel:'chrome',headless:true})
  const dummy='Simulated_Secret_2026'
  const key='dummy_key_01'
  async function visitor(handle) {
    const ctx=await browser.newContext({viewport:{width:1280,height:820}})
    const calls=[],faults=[]
    let fail=false
    ctx.on('page',p=>p.on('pageerror',e=>exceptions.push(e.message)))
    await ctx.route('https://codeforces.com/**',async route=>{
      const req=route.request(),url=new URL(req.url()),q=url.searchParams
      const method=url.pathname.split('/').at(-1)
      const cors={'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}
      calls.push({method,at:Date.now()})
      try {
        assert(!req.url().includes(dummy))
        assert.equal(req.headers().referer,undefined)
        assert.equal(req.headers().cookie,undefined)
        if(fail&&method==='contest.status') {
          fail=false
          return route.fulfill({status:429,headers:cors,json:{status:'FAILED',comment:'Call limit exceeded'}})
        }
        let result
        if(method==='user.info') {
          assert.equal(q.get('handles'),handle)
          result=[{handle}]
        } else if(method==='contest.list') {
          result=[{id:123,phase:'CODING',name:'Open round'}]
        } else if(method==='contest.status') {
          assert.equal(q.get('handle'),handle)
          result=[{id:101,author:{participantType:'CONTESTANT'},relativeTimeSeconds:4,creationTimeSeconds:123,
            problem:{index:'A',name:'Round '+handle},verdict:'OK',testset:'TESTS',passedTestCount:8,programmingLanguage:'C++20'}]
        } else if(method==='contest.standings'){
          assert.equal(url.search,'?contestId=123')
          result={contest:{name:'Open round',id:123,phase:'CODING',durationSeconds:7200,startTimeSeconds:Math.floor(Date.now()/1000)-100},
            problems:[{index:'A',name:'Round A'}],
            rows:['one','two','pal'].map((n,i)=>({rank:i+1,party:{members:[{handle:n}]},points:500-10*i,penalty:0}))}
        } else if(method==='user.friends'){
          const sig=q.get('apiSig')
          assert.equal(q.get('apiKey'),key)
          assert.equal(q.get('onlyOnline'),'false')
          const expected=sig.slice(0,6)+'/user.friends?apiKey='+key+'&onlyOnline=false&time='+q.get('time')+'#'+dummy
          assert.equal(sig.slice(6),createHash('sha512').update(expected).digest('hex'))
          result=['pal','private_'+handle]
        } else throw Error('Unknown method')
        return route.fulfill({headers:cors,json:{status:'OK',result}})
      }catch(e){
        faults.push(e)
        return route.abort()
      }
    })
    const p=await ctx.newPage()
    p.setDefaultTimeout(24000)
    await p.goto(site)
    await p.waitForSelector('#setup')
    await p.fill('#handle',handle)
    await p.check('#remember')
    await p.click('#go')
    await p.waitForSelector('#setup',{state:'hidden'})
    await p.waitForSelector('#field .mine')
    await p.waitForSelector('#attempts tbody tr')
    assert.match(await p.innerText('#latest'),new RegExp('Round '+handle))
    return {ctx,p,calls,faults,limit:()=>{fail=true}}
  }
  try{
    const [a,b]=await Promise.all([visitor('one'),visitor('two')])
    const other=await a.ctx.newPage()
    await other.goto(site)
    await other.waitForSelector('#field .mine')
    await other.waitForSelector('#attempts tbody tr')
    assert.equal(a.calls.filter(c=>c.method==='contest.standings').length,1)
    assert.equal(await other.innerText('#user'),'one')
    assert.equal(await b.p.innerText('#user'),'two')
    await a.p.click('#manage')
    assert.equal(await a.p.locator('#saveKey').count(),0)
    await a.p.fill('#apiKey',key)
    await a.p.fill('#secret',dummy)
    await a.p.click('#connect')
    await a.p.waitForSelector('#group .mine')
    assert.match(await a.p.innerText('#unranked'),/private_one/)
    for(const p of [b.p,other]){
      assert.doesNotMatch(await p.innerText('#friends'),/private_one/)
      assert.ok(await p.isVisible('#linkFriends'))
    }
    for(const p of [a.p,b.p,other]){
      const stored=await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage,document.cookie]))
      for(const sensitive of [dummy,key,'private_one'])assert(!stored.includes(sensitive))
    }
    await a.p.click('#manage')
    await a.p.click('#disconnect')
    await a.p.waitForSelector('#linkFriends')
    assert.doesNotMatch(await a.p.innerText('#friends'),/private_one/)
    a.limit()
    await a.p.waitForSelector('#statusError:not(:empty)')
    assert.match(await a.p.innerText('#latest'),/Round one/)
    await a.p.waitForSelector('#statusError:empty',{state:'attached'})
    assert.equal(a.calls.filter(c=>c.method==='contest.standings').length,1)
    assert.equal(b.calls.filter(c=>c.method==='user.friends').length,0)
    await a.p.close()
    await other.waitForFunction(()=>document.getElementById('statusAge').textContent.includes('0s ago')&&document.getElementById('healthState').textContent==='Connected')
    await other.waitForTimeout(5400)
    assert.equal(a.calls.filter(c=>c.method==='contest.standings').length,2)
    for(const visitor of [a,b]){
      assert.deepEqual(visitor.faults,[])
      for(let i=1;i<visitor.calls.length;i++)assert(visitor.calls[i].at-visitor.calls[i-1].at>2000,'Checks were too close together')
    }
    assert(assets.every(request=>/^GET \/(?:[\w.-]+\?v=[\da-f]{12})?$/.test(request)))
    assert.deepEqual(exceptions,[])
    console.log('Only static asset requests reached the host. Visitor API counts',a.calls.length,b.calls.length)
  }finally{
    await browser.close()
    server.closeAllConnections()
    server.close()
  }
})

test('remembered friends, browser restart, refresh, handle changes and storage controls', {timeout:140000},async()=>{
  const {mkdtemp}=require('node:fs/promises')
  const {tmpdir}=require('node:os')
  const {join}=require('node:path')
  const {preview}=await import('./preview.mjs')
  const server=await preview()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  const folder=await mkdtemp(join(tmpdir(),'contestpulse-profile-'))
  let ctx,friendCalls=0,fail=false,failDiscovery=false
  const errors=[]
  const storageKey='contestpulse.friends.v1'
  const readList=page=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),storageKey)
  async function open(blocked=false){
    ctx=await chromium.launchPersistentContext(folder,{channel:'chrome',headless:true,viewport:{width:1280,height:840}})
    ctx.setDefaultTimeout(25000)
    if(blocked)await ctx.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw Error('Storage denied')}}))
    await ctx.route('https://codeforces.com/**',async route=>{
      const u=new URL(route.request().url())
      const method=u.pathname.split('/').pop()
      const q=u.searchParams
      const id=Number(q.get('contestId'))
      const headers={'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}
      let result
      if(method==='user.info')result=[{handle:q.get('handles')}]
      else if(method==='contest.list'){
        if(failDiscovery)return route.abort()
        result=[{id:201,phase:'CODING',name:'Current round'},{id:200,phase:'FINISHED',name:'Previous round'}]
      }else if(method==='contest.status')result=[]
      else if(method==='contest.standings'){
        result={contest:{id,name:'Contest '+id,phase:id===200?'FINISHED':'CODING',durationSeconds:7200,startTimeSeconds:Math.floor(Date.now()/1000)-40},
          problems:[{index:'A',name:'One'}],
          rows:['racer','firstPal','nextPal','other'].map((n,i)=>({rank:i+1,party:{members:[{handle:n}]},points:500-i,penalty:0}))}
      }else if(method==='user.friends'){
        friendCalls++
        if(fail)return route.fulfill({status:503,headers,json:{status:'FAILED'}})
        result=friendCalls===1?['firstPal']:['nextPal']
      }else throw Error(method)
      await route.fulfill({headers,json:{status:'OK',result}})
    })
    const page=await ctx.newPage()
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(url)
    return page
  }
  async function track(p,handle,id) {
    if(await p.isVisible('#settings'))await p.click('#settings')
    await p.fill('#handle',handle)
    await p.fill('#contest',id)
    await p.check('#remember')
    await p.click('#go')
    await p.waitForSelector('#setup',{state:'hidden'})
    await p.waitForSelector('#field .mine')
  }
  async function connect(p,refresh=false) {
    await p.click('#manage')
    if(refresh)await p.click('#refreshList')
    await p.fill('#apiKey','dummy_123456')
    await p.fill('#secret','dummy_654321')
    await p.check('#rememberFriends')
    await p.click('#connect')
    await p.waitForSelector(fail?'#authError:not(:empty)':'#group .mine')
    if(!fail)await p.waitForSelector('#auth',{state:'hidden'})
  }
  try{
    let p=await open()
    assert.ok(await p.isVisible('#handle'))
    assert.equal(await p.locator('#demo').count(),0)
    assert.ok(await p.isHidden('main'))
    await track(p,'racer','100')
    await connect(p)
    const saved=await readList(p)
    assert.deepEqual(Object.keys(saved).sort(),['checked','handle','names'])
    assert.deepEqual(saved.names,['firstPal'])
    assert(!JSON.stringify(await ctx.storageState()).includes('dummy_'))
    await p.reload()
    await p.waitForSelector('#group .mine')
    assert.match(await p.innerText('#group'),/firstPal/)
    await ctx.close()
    p=await open()
    await p.waitForSelector('#group .mine')
    assert.equal(friendCalls,1)
    assert.match(await p.innerText('#listStatus'),/Saved list/)
    await track(p,'racer','200')
    await p.waitForSelector('#group .mine')
    assert.equal(friendCalls,1)
    await p.reload()
    await p.waitForSelector('#choices .choice')
    assert.match(await p.innerText('#previous'),/#200/)
    assert.match(await p.innerText('#choices'),/Current round/)
    failDiscovery=true
    await p.reload()
    await p.waitForSelector('#formError:not(:empty)')
    await p.click('#previous')
    await p.waitForSelector('#group .mine')
    fail=true
    await connect(p,true)
    assert.deepEqual((await readList(p)).names,['firstPal'])
    await p.click('#auth .close')
    fail=false
    await connect(p,true)
    assert.deepEqual((await readList(p)).names,['nextPal'])
    assert.doesNotMatch(await p.innerText('#group'),/firstPal/)
    const sibling=await ctx.newPage()
    await sibling.goto(url)
    await sibling.click('#previous')
    await sibling.waitForSelector('#group .mine')
    await p.click('#manage')
    await p.click('#disconnect')
    await sibling.waitForSelector('#linkFriends')
    assert.equal(await readList(p),null)
    await sibling.close()
    await connect(p)
    await track(p,'other','201')
    assert.equal(await readList(p),null)
    assert.ok(await p.isVisible('#linkFriends'))
    await connect(p)
    await p.click('#settings')
    await p.click('#forgetDevice')
    await p.waitForSelector('main',{state:'hidden'})
    assert.equal(await p.inputValue('#handle'),'')
    assert.equal(await readList(p),null)
    assert.equal(await p.evaluate(()=>localStorage.getItem('contestpulse.round')),null)
    await ctx.close()
    p=await open(true)
    await track(p,'racer','100')
    await connect(p)
    assert.match(await p.innerText('#friendsError'),/storage is unavailable/i)
    assert.deepEqual(errors,[])
  }finally{
    await ctx?.close()
    server.closeAllConnections()
    server.close()
  }
})
