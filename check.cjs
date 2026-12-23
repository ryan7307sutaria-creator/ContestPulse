const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {once}=require('node:events')
const {performance}=require('node:perf_hooks')
const {tmpdir}=require('node:os')
const {mkdtemp}=require('node:fs/promises')
const {join}=require('node:path')

async function run(){
  const {dashboard}=await import('./server.mjs')
  const {createApi,FeedError}=await import('./codeforces.mjs')
  const {createPrivate}=await import('./private.mjs')
  const live=process.argv.includes('--live')
  const preview=process.argv.includes('--preview')
  const folder=await mkdtemp(join(tmpdir(),'pulse-check-'))
  let hits=0, checks=0, friendChecks=0
  const detect=[]
  const mock={
    identify:async handle=>handle,
    discover:async()=>({rounds:[{id:2304,name:'Test round',phase:'CODING'}]}),
    status:async()=>{
      hits++
      const verdict=hits===1?'TESTING':hits===2?'OK':'WRONG_ANSWER'
      if(hits===4)throw new FeedError('Test delay')
      detect.push(performance.now())
      return {checked:Date.now(),data:[{id:900,index:'A',verdict,author:{participantType:'CONTESTANT'},problem:{name:'Test problem',index:'A'},
        relativeTimeSeconds:502,creationTimeSeconds:1781111111,testset:hits===2?'PRETESTS':'TESTS',passedTestCount:hits,timeConsumedMillis:22,memoryConsumedBytes:1000,programmingLanguage:'GNU C++17'}]}
    },
    board:async()=>{
      checks++
      return {checked:Date.now(),maxAge:60,data:{
        contest:{id:2304,name:'Test round',durationSeconds:7200,startTimeSeconds:Math.floor(Date.now()/1000)-500,phase:'CODING'},
        problems:[{index:'A',name:'Test problem'}],
        rows:['friend1','guest','friend2','example'].map((name,i)=>({
          rank:i===1?1:i+1,party:{members:[{handle:name}]},points:100-i,penalty:0
        }))
      }}
    },
    friends:async credentials=>{
      friendChecks++
      if(credentials.key==='bad-key')throw new FeedError('Connection refused','auth')
      return {checked:Date.now(),data:['friend1','friend2','notRanked']}
    }
  }
  const api=live?createApi():mock
  const hosted=process.argv.includes('--hosted')
  if(hosted&&!live)throw Error('Use --hosted --live for the direct public API check, or run hosted.test.cjs for simulations.')
  const server=hosted?await (await import('./preview.mjs')).preview():dashboard(api,createPrivate(api,folder))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try {
    const errors=[]
    const ctx=await browser.newContext({viewport:{width:1440,height:1080}})
    const p=await ctx.newPage()
    p.on('pageerror',e=>{errors.push(e); console.error(e.message)})
    p.on('console',e=>{if(e.type()==='error'&&!e.text().includes('502'))console.log(e.text().split('?')[0].slice(0,120))})
    p.setDefaultTimeout(25000)
    await p.goto(url)
    const body=()=>p.locator('body').innerText()
    const width=()=>p.locator('body').evaluate(el=>el.scrollWidth)
    await p.waitForSelector('#setup')
    assert.ok(await p.locator('main').isHidden())
    assert.equal(await p.locator('[data-index]').count(),0)
    assert.doesNotMatch(await body(),/demo|sample data/i)
    if(preview)await p.screenshot({path:'previews/start.png',fullPage:true})
    for(const w of [1280,1090,900,620,390,360,320]){
      await p.setViewportSize({width:w,height:840})
      assert.equal(await width(),w)
      if(w===390&&preview)await p.screenshot({path:'previews/start-mobile.png',fullPage:true})
    }
    async function track(page,handle,auto=false){
      await page.fill('#contest',auto?'':'https://codeforces.com/contest/2304')
      await page.fill('#handle',handle)
      await page.check('#remember')
      await page.click('#go')
      if(auto)await page.click('.choice')
      await page.waitForSelector('#setup',{state:'hidden'})
    }
    await track(p,live?'toan149':'example',!live)
    await p.waitForSelector('#attempts tbody tr, #statusError:not(:empty)')
    await p.waitForSelector('#title:text("Round"), #title:text("round"), #boardError:not(:empty)')
    assert.equal(await p.innerText('#statusError'),'')
    assert.equal(await p.innerText('#boardError'),'')
    await p.click('[data-panel=overall]')
    assert.ok(await p.locator('#field tr.mine').isVisible())
    await p.click('[data-panel=history]')
    if(live){
      console.log((await body()).slice(0,550))
      assert.equal(await p.locator('#attempts tbody tr').count(),11)
      assert.equal(await p.locator('.problem').count(),10)
      await p.setViewportSize({width:1280,height:1000})
      assert.equal((await p.textContent('#fieldSize')).trim(),'8,350')
      await p.click('#leaders')
      await p.click('#next')
      assert.match(await p.innerText('#range'),/21–40/)
      await p.click('#around')
      await p.selectOption('#filter','fail')
      assert.equal(await p.locator('#attempts tbody tr').count(),2)
      await p.selectOption('#filter','')
      await p.fill('#search','toan149')
      assert.equal(await p.locator('#field tbody tr.mine').count(),1)
      if(preview)await p.screenshot({path:'previews/round.png',fullPage:true})
      await p.click('[data-index=E]')
      assert.equal(await p.locator('#attempts tbody tr').count(),2)
    }else{
      const latency=[]
      assert.match(await p.innerText('#latest'),/Testing/)
      await p.setViewportSize({width:1280,height:950})
      const p2=await ctx.newPage()
      await p2.goto(url)
      await p2.waitForSelector('#attempts tbody tr')
      assert.equal(checks,1)
      assert.equal(hits,1)
      await p.focus('#filter')
      await p.waitForSelector('#latest .pass')
      latency.push(Math.round(performance.now()-detect[1]))
      assert.equal(await p.locator('#filter').evaluate(x=>x===document.activeElement),true)
      await p.click('#manage')
      await p.fill('#apiKey','bad-key')
      await p.fill('#secret','dummy-secret')
      await p.click('#connect')
      await p.waitForSelector('#authError:not(:empty)')
      await p.fill('#apiKey','dummy-key')
      await p.fill('#secret','dummy-secret')
      await p.check('#saveKey')
      await p.click('#connect')
      await p.waitForSelector('#group tr.mine')
      assert.match(await p.innerText('#unranked'),/notRanked/)
      assert.equal(await p.locator('#group tbody tr').count(),3)
      assert.equal(friendChecks,2)
      assert.ok(!(await p.evaluate(()=>JSON.stringify(localStorage))).includes('dummy'))
      assert.equal((await ctx.cookies()).find(c=>c.name==='grid_session').httpOnly,true)
      await p2.reload()
      await p2.waitForSelector('#group tr.mine')
      await p.waitForSelector('#latest .fail')
      latency.push(Math.round(performance.now()-detect[2]))
      console.log('Simulated change to browser observation (ms, includes test harness)',latency)
      assert.equal(await p.locator('#attempts tbody tr').count(),1)
      const anon=await browser.newPage()
      await anon.goto(url)
      await track(anon,'example')
      await anon.waitForSelector('#linkFriends')
      assert.doesNotMatch(await anon.innerText('#group'),/friend1/)
      await anon.close()
      await p.waitForSelector('#statusError:not(:empty)')
      assert.match(await p.innerText('#latest'),/Wrong answer/)
      await p.waitForSelector('#statusError:empty',{state:'attached'})
      assert.equal(await p.innerText('#statusError'),'')
      await p.click('#manage')
      await p.click('#disconnect')
      await p2.waitForSelector('#linkFriends')
      await p.waitForSelector('#linkFriends')
      assert.doesNotMatch(await p.innerText('#friends'),/friend1/)
      assert.equal(checks,1)
      console.log('Shared streams, rejudging, stale data recovery and private account isolation passed')
    }
    assert.deepEqual(errors,[])
    console.log(live?'Codeforces checks passed':'Simulation checks passed')
  }finally{
    await browser.close()
    server.closeAllConnections()
    server.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
