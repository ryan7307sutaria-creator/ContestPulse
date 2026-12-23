import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { createApi, FeedError } from './codeforces.mjs'
import { createPrivate, sessionId, cookie } from './private.mjs'
import { createStreams } from './streams.mjs'

const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css','/racer.svg':'racer.svg','/model.js':'model.js','/icon.svg':'icon.svg','/transport.js':'transport.js'}
const mime={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'}
const validHandle=h=>typeof h==='string'&&/^[\w.-]{1,32}$/.test(h)
const validId=id=>/^[1-9]\d{0,7}$/.test(String(id))
async function body(req) {
  let text=''
  req.setEncoding('utf8')
  for await(const chunk of req) {
    text+=chunk
    if(text.length>2048)throw new FeedError('Request too large.','input')
  }
  try { return JSON.parse(text) }catch{throw new FeedError('Invalid form.','input')}
}

export function dashboard(api=createApi(),privateSessions=createPrivate(api)) {
  const subscribe=createStreams(api)
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port
    const origin='http://'+host
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; base-uri 'none'")
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    if(req.headers.host!==host||req.headers.origin&&req.headers.origin!==origin)return res.writeHead(403).end()
    const json=(obj,code=200)=>{
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(obj))
    }
    try {
      const {pathname,searchParams:q}=new URL(req.url,origin)
      if(req.method==='GET'&&pathname==='/api/health')return json({app:'ContestPulse',version:2})
      if(req.method==='GET'&&Object.hasOwn(files,pathname)) {
        const file=files[pathname]
        res.setHeader('Content-Type',mime[file.split('.').pop()]+'; charset=utf-8')
        return res.end(await readFile(new URL(file,import.meta.url)))
      }
      const token=sessionId(req)
      if(req.method==='POST') {
        if(req.headers.origin!==origin||req.headers['content-type']!=='application/json')return res.writeHead(403).end()
        const input=await body(req)
        if(pathname==='/api/forget') {
          await privateSessions.forget(token)
          res.setHeader('Set-Cookie',cookie(null))
          return json({ok:true})
        }
        if(!validHandle(input?.handle))return json({error:'Enter a Codeforces handle.'},400)
        if(pathname==='/api/resolve') {
          const handle=await api.identify(input.handle)
          if(input.id) {
            if(!validId(input.id))return json({error:'Invalid contest ID.'},400)
            return json({handle,selected:String(input.id)})
          }
          return json({handle,...await api.discover(handle)})
        }
        if(pathname==='/api/connect'&&validId(input.contest)) {
          const id=await privateSessions.connect(token,input)
          res.setHeader('Set-Cookie',cookie(id,input.remember===true))
          return json({ok:true})
        }
      }
      if(req.method==='GET'&&pathname==='/events') {
        if(req.headers['sec-fetch-site']!=='same-origin'&&req.headers.origin!==origin)return res.writeHead(403).end()
        const id=q.get('id'),handle=q.get('handle')
        if(!validHandle(handle)||!validId(id))return res.writeHead(400).end()
        res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'})
        res.write('retry: 3500\n\n')
        const emit=(topic,data)=>{
          if(!res.destroyed&&!res.writableEnded)res.write('event: '+topic+'\ndata: '+JSON.stringify(data)+'\n\n')
        }
        const timer=setInterval(()=>res.write(': keepalive\n\n'),15000)
        const stop=subscribe(id,handle,emit)
        let leave
        res.on('close',()=>{clearInterval(timer);stop();leave?.()})
        try{
          leave=await privateSessions.watch(token,handle,id,emit)
          if(res.destroyed)leave()
        }catch{emit('friends',{connected:false,error:'Could not unlock your connection. Please reconnect.'})}
        return
      }
      res.writeHead(404).end()
    }catch(e) {
      if(!res.headersSent)json({error:e instanceof FeedError?e.message:'Service unavailable. Try again.'},e.type==='input'?400:502)
      else res.end()
    }
  })
  return server
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const port=Number(process.env.PORT||4317)
  const server=dashboard()
  const url='http://127.0.0.1:'+port
  function ready() {
    console.log('ContestPulse running at '+url)
    if(process.platform==='win32'&&process.argv.includes('--open')){
      const browser=spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],
        {windowsHide:true,detached:true,stdio:'ignore'})
      browser.on('error',()=>console.log('Open the address above in your browser.'))
      browser.unref()
    }
  }
  server.on('error',async err=>{
    if(err.code==='EADDRINUSE'&&process.argv.includes('--open')){
      const existing=await fetch(url+'/api/health',{signal:AbortSignal.timeout(1800),redirect:'error'})
        .then(r=>r.json()).catch(()=>null)
      if(existing?.app==='ContestPulse'&&existing.version===2)return ready()
    }
    console.error(err.code==='EADDRINUSE'?'Port already in use. Check the running dashboard.':'Could not start dashboard.')
    process.exitCode=1
  })
  server.listen(port,'127.0.0.1',ready)
}
