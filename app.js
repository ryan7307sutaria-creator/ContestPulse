import { category, verdict, result, parseId, matches, groupFor, clock } from './model.js'
import { openFeed, post, hosted } from './transport.js'

const $=id=>document.getElementById(id)
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const num=x=>x==null?'—':x.toLocaleString('en-US')
const now=()=>Math.floor(Date.now()/1000)
const empty=t=>'<div class="empty">'+t+'</div>'
const icons={
  users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 4q7 3 0 7 M18 15q4 0 4 6',
  plug:'M13 5l6 6 M14 8l-4 4 M17 11l-4 4 M17 3l4 4 M8 11l5 5-3 3q-2 2-5-1t0-5z M5 18l-3 3',
  trophy:'M7 3h10v6a5 5 0 0 1-10 0z M7 5H3q0 7 5 7 M17 5h4q0 7-5 7 M12 14v6 M7 21h10',
  flag:'M4 21V4q3-2 8 0t8 0v10q-4 2-8 0t-8 0 M4 9q3-2 8 0t8 0 M9 3v10 M15 5v10',
  pass:'M21 12a9 9 0 1 1-5-8 M8 11l4 4 9-10',
  fail:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0 M9 9l6 6 M15 9l-6 6',
  wait:'M21 12a9 9 0 1 1-9-9 M16 4l.1.1 M20 8l.1.1',
  partial:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 3v18',
  idle:'M6 12h12',
  bolt:'M13 2 4 14h7l-1 8 10-13h-8z',
  edit:'M14 6l4 4 M4 16 17 3l4 4-13 13-5 1z'
}
function icon(name) {
  return '<svg aria-hidden="true" class="'+(name==='wait'?'spin':'')+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="'+icons[name]+'"/></svg>'
}
for(const b of document.querySelectorAll('[data-icon]'))b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon))

let stream,session,handle,board,history,connection,roundHint,selected,kind,feedHealth,mode,people,own
let anchor=0,view='around',query='',lastGroup='',autoKind=true
const pageSize=20
const labels={CODING:'Coding',BEFORE:'Upcoming',PENDING_SYSTEM_TEST:'Awaiting system test',SYSTEM_TEST:'System testing',FINISHED:'Finished'}
const types={CONTESTANT:'Official',PRACTICE:'Practice',VIRTUAL:'Virtual',OUT_OF_COMPETITION:'Out of competition',MANAGER:'Manager'}
const active=()=>board?.contest||roundHint
const filteredHistory=()=>history?.filter(s=>s.type===kind)||[]

function put(id,html,highlight=false) {
  const el=$(id)
  if(el._html===html)return
  el._html=html
  const top=el.scrollTop,left=el.scrollLeft
  const focus=el.contains(document.activeElement)?document.activeElement.dataset.focus:null
  el.innerHTML=html
  if(focus) [...el.querySelectorAll('[data-focus]')].find(t=>t.dataset.focus===focus)?.focus({preventScroll:true})
  el.scrollTop=top
  el.scrollLeft=left
  if(highlight&&!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.animate([{filter:'brightness(1.35)'},{filter:'brightness(1)'}],{duration:600})
  }
}
function age(ts) {
  if(!ts)return 'waiting'
  const s=Math.max(0,Math.floor((Date.now()-ts)/1000))
  return s<60?s+'s ago':s<3600?Math.floor(s/60)+'m ago':Math.floor(s/3600)+'h ago'
}
function tick() {
  if(!session)return
  const c=active(), start=c?.startTimeSeconds, dur=c?.durationSeconds
  const elapsed=now()-start
  const before=elapsed<0
  const finished=c?.phase==='FINISHED'
  $('clockLabel').textContent=finished?'Duration':before?'Starts in':'Time remaining'
  $('clock').textContent=dur&&start?clock(finished?dur:before?-elapsed:dur-elapsed):'--:--:--'
  $('progress').value=finished?1:dur&&start?Math.min(1,Math.max(0,elapsed/dur)):0
  const offline=mode==='offline'
  $('retry').hidden=!offline
  const delayed=offline||feedHealth.status.error||feedHealth.board.error||connection.error
  $('healthState').className=delayed?'down':mode==='opening'?'wait':'up'
  $('healthState').textContent=offline?'Reconnecting':delayed?'Delayed':mode==='opening'?'Connecting':finished?'Completed round':'Connected'
  $('statusAge').textContent='Verdicts · '+age(feedHealth.status.checked)
  $('boardAge').textContent='Standings · '+age(feedHealth.board.checked)+' · cached'
}
function movement(r) {
  const d=r?.delta
  if(!d)return '<span class="muted">—</span>'
  return '<span class="move '+(d>0?'up':'down')+'">'+(d>0?'↑':'↓')+' '+num(Math.abs(d))+'</span>'
}
function group() {
  const list=board?.rows||[]
  own=list.find(r=>matches(r,handle))
  people=groupFor(list,handle,connection.names||[])
}
function renderHeader() {
  const c=active()
  $('title').textContent=c?.name||'Contest #'+session?.id
  $('phase').innerHTML=icon('flag')+esc(c?(labels[c.phase]||c.phase)+(c.frozen?' · Standings frozen':''):'Loading round')
  $('avatar').textContent=handle[0].toUpperCase()
  $('user').textContent=handle
  $('eventId').textContent=' / #'+session.id
  $('mode').textContent=c?.phase==='FINISHED'?'Archive':c?.phase==='CODING'?'Live session':'Tracking'
  const self=people.group.find(r=>matches(r,handle)),icpc=c?.type==='ICPC'
  const solved=new Set(filteredHistory().filter(s=>s.verdict==='OK'&&s.set!=='SAMPLES').map(s=>s.index)).size
  const official=kind==='CONTESTANT'
  const solvedValue=icpc&&own&&official?num(own.points):history?num(solved):'—'
  const moves=own?.delta?movement(own):''
  const items=[
    ['trophy','Global rank',own?'#'+num(own.rank)+moves:board?'Unranked':'—'],
    ['users','Friends rank',connection.connected&&self?'#'+num(self.position)+' <small>/ '+num(people.group.length)+'</small>':'—'],
    ['pass',official?'Solved':(types[kind]||'Other')+' solved',solvedValue+' <small>/ '+(board?.problems.length||'—')+'</small>'],
    ['bolt',icpc?'Penalty':'Points',num(icpc?own?.penalty:own?.points)]
  ]
  put('metrics',items.map(([name,label,value])=>'<div class="metric">'+icon(name)+'<div><label>'+esc(label)+'</label><b>'+value+'</b></div></div>').join(''),!!session)
  tick()
}

function setPanel(name) {
  document.querySelector('.layout').dataset.view=name
  for(const b of $('tabs').children)b.setAttribute('aria-pressed',String(name===b.dataset.panel))
}
$('tabs').onclick=e=>{if(e.target.dataset.panel)setPanel(e.target.dataset.panel)}
function problemStrip() {
  const list=filteredHistory()
  const ps=board?.problems.length?board.problems:[...new Map(list.map(s=>[s.index,s])).values()].reverse()
  $('reset').hidden=!selected&&!$('filter').value
  $('total').textContent=selected?'Problem '+selected:board?ps.length+' problems':''
  put('problems',ps.map(p=>{
    const {best,extra}=result(list.filter(s=>s.index===p.index))
    const g=best?category(best):'idle'
    const text=!best?(history?'Unattempted':'Waiting'):best.set==='PRETESTS'&&best.verdict==='OK'?'Pretests OK':verdict(best)
    return '<button class="problem '+g+'" data-focus="'+esc(p.index)+'" data-index="'+esc(p.index)+'" aria-pressed="'+(selected===p.index)+'" title="'+esc(p.name)+'"><b>'+esc(p.index)+icon(g)+'</b><small>'+esc(text)+(extra?' · Pending':'')+'</small></button>'
  }).join('')||empty(history?'No published problems yet.':'Waiting for problems…'))
}
function tag(s) {
  const g=category(s)
  return '<span class="tag '+g+'">'+icon(g)+esc(verdict(s))+'</span>'
}
function link(s,text,key) {
  return session?'<a data-focus="'+key+s.id+'" href="https://codeforces.com/contest/'+session.id+'/submission/'+s.id+'" rel="noreferrer" target="_blank">'+text+'</a>':text
}
function table(headers,rows) {
  return '<table><thead><tr>'+headers.map(h=>'<th'+(h.startsWith('*')?' class="extra"':'')+'>'+h.replace('*','')+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table>'
}
function renderHistory() {
  const allKinds=[...new Set(['CONTESTANT',...(history||[]).map(s=>s.type)])]
  if(history?.length&&autoKind)kind=history.some(s=>s.type==='CONTESTANT')?'CONTESTANT':history[0].type
  $('types').hidden=allKinds.length===1
  put('kind',allKinds.map(t=>'<option value="'+esc(t)+'">'+esc(types[t]||t)+'</option>').join(''))
  $('kind').value=kind
  const list=filteredHistory()
  const latest=list[0]
  const test=s=>s.test!=null&&s.verdict!=='SUBMITTED'&&s.verdict!=='COMPILATION_ERROR'?num(s.test)+(s.test===1?' test passed':' tests passed'):''
  $('latest').className=latest?category(latest):''
  put('latest',latest?'<div class="letter">'+esc(latest.index)+'</div><div class="latestText"><span class="kicker">Latest submission</span><b>'+
    link(latest,esc(latest.name)+(session?' ↗':''),'pin')+'</b></div><div class="info">'+tag(latest)+'<span>'+esc(test(latest)||latest.language)+'</span></div>':
    '<div class="latestText"><span class="kicker">Latest submission</span><b>'+(history?'No submissions yet':'Checking submissions…')+'</b></div>',!!session)
  document.title=session&&latest?latest.index+' · '+verdict(latest)+' | ContestPulse':'ContestPulse'
  problemStrip()
  const shown=list.filter(s=>(!selected||s.index===selected)&&(!$('filter').value||category(s)===$('filter').value))
  $('count').textContent=shown.length
  const rows=shown.map(s=>{
    const waiting=category(s)==='wait'
    const elapsed=s.elapsed>=0&&s.elapsed<2147483647&&kind!=='PRACTICE'
    const time=elapsed?clock(s.elapsed):new Date(s.time*1000).toLocaleTimeString('en-GB')
    const ms=waiting||s.ms==null?'—':s.ms+' ms',mem=waiting||s.memory==null?'—':num(Math.round(s.memory/1024))+' KB'
    const detail=s.verdict==='PARTIAL'&&s.points!=null?num(s.points)+' pts':test(s)
    return '<tr><td class="num muted" title="'+esc(new Date(s.time*1000).toLocaleString())+'">'+time+'</td><td><b>'+esc(s.index)+'</b><span class="secondary compact">'+esc(s.language)+'</span></td><td>'+link(s,tag(s),'sub')+
      '<span class="secondary">'+esc(detail)+'</span></td><td class="extra muted">'+esc(s.language)+'</td><td class="num">'+ms+'<span class="secondary">'+mem+'</span></td></tr>'
  })
  put('attempts',shown.length?table([kind==='PRACTICE'?'Local':'Elapsed','Task','Verdict','*Language','Time / Mem'],rows):
    empty(history?(list.length?'No attempts match these filters.':'No attempts in this participation.'):'Waiting for Codeforces…'))
  $('historyFoot').textContent=(session?'Verdicts link to submissions. ':'')+(kind!=='CONTESTANT'?'Rank and score use official standings.':'Pretest results can change during system testing.')
  renderHeader()
}
$('kind').onchange=()=>{autoKind=false;kind=$('kind').value;selected='';renderHistory()}
$('filter').onchange=renderHistory
$('reset').onclick=()=>{selected='';$('filter').value='';renderHistory()}
$('problems').onclick=e=>{
  const p=e.target.closest('button')?.dataset.index
  if(p){selected=p===selected?'':p;setPanel('history');renderHistory()}
}
function tower(rows,groupView=false) {
  const icpc=board?.contest.type==='ICPC'
  const headers=[...(groupView?['Pos']:[]),groupView?'Global':'Rank','Handle','Move',icpc?'Solved / Pen.':'Points']
  return table(headers,rows.map(r=>{
    const me=matches(r,handle)
    const team=r.team||r.names.length>1
    const title=(team?'Team · ':'')+r.names.join(', ')
    const name=team?'Team · '+(r.team||r.names.join(', ')):r.names[0]
    return '<tr class="'+(me?'mine':'')+'">'+(groupView?'<td class="num">'+r.position+'</td>':'')+
      '<td class="num">#'+num(r.rank)+'</td><td title="'+esc(title)+'"><i class="bar"></i><b>'+esc(name)+'</b>'+(me?'<span class="you">YOU</span>':'')+'</td>'+
      '<td>'+movement(r)+'</td><td class="num">'+num(r.points)+(icpc?' / '+num(r.penalty):'')+'</td></tr>'
  }))
}
function renderFriends() {
  const {group,unranked}=people
  const {connected,names,loading,error}=connection
  $('friendCount').textContent=connected&&board&&names?group.length:''
  $('manage').textContent=connected||connection.other?'Manage':'Connect'
  $('friendsError').textContent=error||friendWarning
  $('listStatus').textContent=connection.saved?'Saved list · Imported '+stamp(connection.checked)+' · Ranks update with standings':connected&&connection.checked?'Friend list synced '+stamp(connection.checked)+(savedFriends?' · Saved':''):''
  $('unranked').textContent=connected&&board&&unranked.length?'No official rank · '+unranked.join(', '):''
  let html
  if(!connected) html=empty('Connect Codeforces to import your friends automatically.<button id="linkFriends">Connect friends</button>')
  else if(loading||!names)html=empty('Waiting for your friend list…')
  else if(!board)html=empty('Waiting for official standings…')
  else if(!names.length)html=empty('Your Codeforces friend list is empty.')
  else if(!group.some(r=>!matches(r,handle)))html=empty('No other friends ranked yet.')+(group.length?tower(group,true):'')
  else html=tower(group,true)
  const firstRank=html.includes('class="mine"')&&!lastGroup.includes('class="mine"')
  put('group',html,!!lastGroup&&html!==lastGroup)
  if(firstRank) {
    const mine=$('group').querySelector('.mine')
    if(mine)$('group').scrollTop=mine.getBoundingClientRect().bottom-$('group').getBoundingClientRect().bottom
  }
  lastGroup=html
}
function renderField() {
  const rows=board?.rows||[]
  const list=query?rows.filter(r=>[...r.names,r.team||''].some(n=>n.toLowerCase().includes(query))):rows
  if(view==='around')anchor=Math.max(0,rows.indexOf(own)-(innerHeight<900?1:2))
  if(view==='leaders'||anchor>=list.length)anchor=0
  const end=Math.min(anchor+pageSize,list.length)
  $('fieldSize').textContent=board?num(rows.length):''
  $('around').disabled=!own
  $('around').setAttribute('aria-pressed',String(view==='around'&&!!own))
  $('leaders').setAttribute('aria-pressed',String(view==='leaders'||view==='around'&&!own))
  put('field',list.length?tower(list.slice(anchor,end)):empty(!board?'Waiting for standings…':query?'No matching participants.':'No public rows yet.'))
  $('page').hidden=list.length<=pageSize
  $('range').textContent=num(anchor+1)+'–'+num(end)+' of '+num(list.length)
  $('prev').disabled=anchor===0
  $('next').disabled=end>=list.length
}
function navigate(next,offset=0) {
  view=next
  anchor=Math.max(0,offset)
  if(view!=='browse')$('search').value=''
  query=$('search').value.trim().toLowerCase()
  $('field').scrollTop=0
  renderField()
}
$('prev').onclick=()=>navigate('browse',anchor-pageSize)
$('next').onclick=()=>navigate('browse',anchor+pageSize)
$('search').oninput=()=>navigate('browse')
$('around').onclick=()=>navigate('around')
$('leaders').onclick=()=>navigate('leaders')

let generation=0
function openStream() {
  stream?.close()
  mode='opening'
  const current=++generation
  stream=openFeed(session,(topic,data)=>{
    if(generation!==current)return
    if(topic==='friends'){
      receiveFriends(data)
      return
    }
    feedHealth[topic]={checked:data.checked,error:data.error}
    $(topic+'Error').textContent=data.error||''
    $('notice').textContent=feedHealth.status.error&&feedHealth.board.error?'Both feeds are delayed. Check the contest ID or your connection.':''
    if(data.value) {
      if(topic==='status')history=data.value
      else {board=data.value;rememberRound(board.contest);group();renderFriends();renderField()}
      renderHistory()
    }
    tick()
  },state=>{if(generation===current){mode=state;tick()}})
}
$('retry').onclick=openStream
function start(target,hint) {
  generation++
  stream?.close()
  session=target
  handle=session.handle
  roundHint=hint
  connection=restoredList()
  mode='opening'
  board=history=null
  document.body.classList.remove('welcome')
  document.querySelector('header').hidden=document.querySelector('main').hidden=false
  selected=lastGroup=''
  kind='CONTESTANT'
  autoKind=true
  feedHealth={board:{},status:{}}
  for(const id of ['notice','boardError','statusError'])$(id).textContent=''
  $('filter').value=''
  for(const id of ['attempts','group','field'])$(id).scrollTop=0
  group()
  setPanel('history')
  renderHistory()
  renderFriends()
  navigate('around')
  openStream()
}
const storage='contestpulse.round'
const listKey='contestpulse.friends.v1'
const validHandle=h=>typeof h==='string'&&/^[\w.-]{1,32}$/.test(h)
const same=(a,b)=>Boolean(a&&b&&a.toLowerCase()===b.toLowerCase())
const stamp=t=>new Date(t).toLocaleString([], {dateStyle:'medium',timeStyle:'short'})
function read(key) {
  try{return JSON.parse(localStorage.getItem(key))}catch{return null}
}
function write(key,value) {
  try {
    if(value)localStorage.setItem(key,JSON.stringify(value))
    else localStorage.removeItem(key)
    return true
  } catch{return false}
}
function readList(){
  const value=read(listKey)
  if(!validHandle(value?.handle)||!Array.isArray(value.names)||!value.names.every(validHandle)||
    !Number.isFinite(value.checked)||value.checked<=0)return null
  return {handle:value.handle,names:value.names,checked:value.checked}
}
function readRound(){
  const saved=read(storage)
  if(validHandle(saved?.handle)&&/^[1-9]\d{0,7}$/.test(saved.id))
    return {handle:saved.handle,id:String(saved.id),end:Number(saved.end)||0}
  return null
}
let remembered=readRound(),savedFriends=readList()
let saveImport=null,friendWarning='',setupRequest=0
let changes
try {changes=new BroadcastChannel('contestpulse.forget.v1')}catch{}

function restoredList() {
  return same(savedFriends?.handle,handle)?
    {connected:true,saved:true,checked:savedFriends.checked,names:savedFriends.names}:{connected:false}
}
function receiveFriends(data){
  if(data.connected&&Array.isArray(data.names)&&!data.error&&data.checked){
    const persist=saveImport??same(savedFriends?.handle,handle)
    saveImport=null
    friendWarning=''
    if(persist) {
      const record={handle,names:data.names,checked:data.checked}
      if(write(listKey,record))savedFriends=record
      else friendWarning='Browser storage is unavailable. Friends are available for this session only.'
    }else if(same(savedFriends?.handle,handle)){
      write(listKey,null)
      savedFriends=null
    }
  }
  const fallback=restoredList()
  connection=!data.connected&&!data.other&&fallback.saved?{...fallback,error:data.error}:data
  group()
  renderFriends()
  renderHeader()
  if($('auth').open&&$('newKey').hidden&&!connection.connected&&!connection.other)$('auth').close()
}
function rememberRound(c) {
  if(remembered?.id!==session.id||!same(remembered.handle,handle))return
  // Do not undo a concurrent preference change in another tab.
  const prior=readRound()
  if(!same(prior?.handle,handle)||prior.id!==session.id)return
  const end=c.phase==='CODING'?Number(c.startTimeSeconds)+Number(c.durationSeconds):0
  remembered={handle,id:session.id,end:end||0}
  write(storage,remembered)
}
function clearPrivate(){
  savedFriends=null
  saveImport=null
  friendWarning=''
  if(session)receiveFriends({connected:false})
}
function resetPage(){
  generation++
  setupRequest++
  stream?.close()
  stream=null
  session=handle=board=history=connection=people=own=roundHint=feedHealth=null
  remembered=null
  document.title='ContestPulse'
  document.querySelector('header').hidden=document.querySelector('main').hidden=true
  for(const id of ['group','unranked','listStatus','friendSummary','owner','user','metrics','attempts','latest','field','problems']) {
    $(id).replaceChildren()
    delete $(id)._html
  }
  if($('auth').open)$('auth').close()
  if($('setup').open)$('setup').close()
  document.body.classList.add('welcome')
  setup()
}
async function forget(all=false){
  const owner=handle||savedFriends?.handle||remembered?.handle
  await post('forget')
  const stored=readList()
  const clearList=all||same(stored?.handle,owner)
  const removed=!clearList||write(listKey,null)
  if((all&&!write(storage,null)&&readRound())||(!removed&&readList()))
    throw Error('Could not clear browser storage. Remove site data in your browser settings.')
  clearPrivate()
  changes?.postMessage({all,owner})
  if(all)resetPage()
}
function onForget(all,owner){
  if(!all&&!same(owner,handle||savedFriends?.handle))return
  if(hosted)post('forget')
  clearPrivate()
  if($('auth').open)$('auth').close()
  if(all)resetPage()
  else if(!session)setup()
}
if(changes)changes.onmessage=e=>onForget(e.data?.all,e.data?.owner)
window.addEventListener('storage',e=>{
  if(e.key===storage)remembered=readRound()
  if(e.key===null){onForget(true);return}
  if(e.key!==listKey)return
  const old=savedFriends
  savedFriends=readList()
  if(old&&!same(old.handle,savedFriends?.handle))onForget(false,old.handle)
  if(session&&same(savedFriends?.handle,handle)&&(!connection.connected||connection.saved))receiveFriends({connected:false})
})
function setup(){
  setupRequest++
  const user=session?.handle||remembered?.handle||savedFriends?.handle||''
  $('handle').value=user
  $('contest').value=''
  $('remember').checked=!!remembered
  $('formError').textContent=''
  $('choices').replaceChildren()
  $('setupTitle').textContent=session?'Change contest':'Track a contest'
  $('switchWarn').hidden=!(connection?.connected||savedFriends)
  $('previous').hidden=!!session||!remembered
  $('previous').textContent=remembered?'Open previous contest #'+remembered.id:''
  $('forgetDevice').hidden=!(remembered||savedFriends||connection?.connected)
  $('setupHelp').textContent='Follow your submissions, friends and standings in one place.'
  busy(false)
  if(!$('setup').open){
    if(session)$('setup').showModal()
    else $('setup').show()
  }
  if(session)$('contest').focus()
  else $('handle').focus({preventScroll:true})
}
function busy(wait) {
  $('go').disabled=$('handle').disabled=$('contest').disabled=wait
  $('go').textContent=wait?'Checking…':'Find contest'
}
$('settings').onclick=setup
for(const button of document.querySelectorAll('.close'))button.onclick=()=>button.closest('dialog').close()
$('setup').oncancel=e=>{if(!session)e.preventDefault()}
async function switchTo(next,hint) {
  const previous=handle||savedFriends?.handle||remembered?.handle
  if(previous&&!same(previous,next.handle))await forget()
  if(!$('setup').open)return
  setupRequest++
  remembered=$('remember').checked?next:null
  const persisted=write(storage,remembered)
  $('setup').close()
  start(next,hint)
  if(!persisted&&remembered)$('notice').textContent='Browser storage is unavailable. This round will not be remembered.'
}
function formError(e){$('formError').textContent=e.message}
$('forgetDevice').onclick=()=>forget(true).catch(formError)
$('previous').onclick=()=>{
  if(remembered)switchTo({handle:remembered.handle,id:remembered.id}).catch(formError)
}
for(const id of ['handle','contest'])$(id).oninput=()=>{
  $('choices').replaceChildren()
  $('formError').textContent=''
  $('previous').hidden=!!session||!remembered||!same(remembered.handle,$('handle').value.trim())
}
function choices(data,returning) {
  const box=$('choices')
  box.replaceChildren()
  const heading=document.createElement('p')
  const live=data.rounds.some(c=>!['BEFORE','FINISHED'].includes(c.phase))
  heading.textContent=live?'Choose a running round.':'No round is running. Choose a recent or upcoming contest.'
  box.append(heading)
  for(const c of data.rounds) {
    if(returning&&String(c.id)===remembered?.id)continue
    const b=document.createElement('button')
    b.type='button'
    b.className='choice'
    b.innerHTML=esc(c.name)+'<small>'+esc(labels[c.phase]||c.phase)+'</small>'
    b.onclick=()=>switchTo({handle:data.handle,id:String(c.id)},c).catch(formError)
    box.append(b)
  }
  if(!returning)box.querySelector('button')?.focus()
}
async function findContest(returning=false){
  const request=++setupRequest
  const raw=$('contest').value.trim()
  const id=parseId(raw)
  if(raw&&!id){$('formError').textContent='Enter a contest ID or a Codeforces contest URL.';return}
  busy(true)
  $('choices').replaceChildren()
  $('formError').textContent=''
  try {
    const data=await post('resolve',{handle:$('handle').value.trim(),id})
    if(request!==setupRequest||!$('setup').open)return
    if(returning) {
      const ongoing=data.rounds.find(c=>String(c.id)===remembered?.id&&!['FINISHED','BEFORE'].includes(c.phase))
      if(ongoing&&same(remembered.handle,data.handle))await switchTo({handle:data.handle,id:String(ongoing.id)},ongoing)
      else choices(data,true)
    }else if(data.selected)await switchTo({handle:data.handle,id:String(data.selected)},data.rounds?.find(c=>c.id===data.selected))
    else choices(data,false)
  } catch(e){if(request===setupRequest)formError(e)}
  finally{if(request===setupRequest)busy(false)}
}
$('setupForm').onsubmit=e=>{e.preventDefault();findContest()}

function auth(refresh=false) {
  if(!session)return setup()
  const connected=!!(connection.connected||connection.other)&&!refresh
  $('authTitle').textContent=connected?'Your friends':refresh?'Refresh friend list':'Connect friends'
  $('newKey').hidden=$('connect').hidden=connected
  $('linked').hidden=$('disconnect').hidden=!connected
  $('refreshList').hidden=connection.other||!connection.saved&&!hosted
  $('owner').textContent=handle
  $('rememberFriends').checked=same(savedFriends?.handle,handle)
  $('friendSummary').textContent=connection.other?'A different account is linked. Disconnect it before connecting this handle.':
    (connection.names?.length??0)+' friends · '+(connection.checked?stamp(connection.checked):'Waiting for Codeforces')+
    (connection.saved?'. Rankings update automatically. To import friends you added or removed, reconnect with your key and secret.':
      '. Membership syncs automatically while connected.')
  $('authError').textContent=''
  $('connect').textContent=refresh?'Refresh friend list':'Connect friends'
  if(!$('auth').open)$('auth').showModal()
  if(!connected)$('apiKey').focus()
}
$('private').onclick=$('manage').onclick=()=>auth()
$('group').onclick=e=>{if(e.target.id==='linkFriends')auth()}
$('auth').onclose=()=>$('friendForm').reset()
$('refreshList').onclick=async()=>{
  if(connection.saved)return auth(true)
  $('refreshList').disabled=true
  try{
    await post('refresh')
    $('auth').close()
  }catch(e){$('authError').textContent=e.message}
  finally{$('refreshList').disabled=false}
}
async function changeConnection(link) {
  $('authError').textContent=''
  const button=link?$('connect'):$('disconnect')
  button.disabled=true
  const cancel=new AbortController()
  const label=button.textContent
  button.textContent=link?'Connecting…':'Disconnecting…'
  const target=session
  let completed=false
  try{
    if(link){
      saveImport=$('rememberFriends').checked
      if(hosted)$('auth').addEventListener('close',()=>post('forget'),{signal:cancel.signal})
      const action=post('connect',{handle,contest:session.id,key:$('apiKey').value.trim(),secret:$('secret').value.trim(),remember:!hosted&&$('saveKey').checked})
      $('secret').value=$('apiKey').value=''
      await action
    }else await forget()
    completed=true
    if(session!==target)return
    cancel.abort()
    $('auth').close()
    if(!hosted)openStream()
  }catch(e){$('authError').textContent=e.message}
  finally{
    if(!completed)saveImport=null
    cancel.abort()
    button.disabled=false
    button.textContent=label
  }
}
$('friendForm').onsubmit=e=>{e.preventDefault();changeConnection(true)}
$('disconnect').onclick=()=>changeConnection(false)
if(remembered?.end>now()){
  $('setup').close()
  start({handle:remembered.handle,id:remembered.id})
}else{
  setup()
  if(remembered)findContest(true)
}
setInterval(tick,1000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()})
