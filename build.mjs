import { readFile, writeFile, mkdir, readdir, lstat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const root=new URL('./',import.meta.url)
const dir=new URL('dist/',root)
const sources={
  'index.html':'index.html','style.css':'style.css','app.js':'app.js','model.js':'model.js',
  'icon.svg':'icon.svg','racer.svg':'racer.svg','api-core.js':'api-core.mjs',
  'streams.js':'streams.mjs','transport.js':'public-site/transport.js'
}
const assets={}
for(const [output,source] of Object.entries(sources)){
  const text=await readFile(new URL(source,root),'utf8')
  assets[output]=text.replaceAll('\r\n','\n').replaceAll(".mjs'",".js'")
}
const policy=[
  "default-src 'none'","script-src 'self'","style-src 'self'","img-src 'self'",
  "connect-src https://codeforces.com/api/","base-uri 'none'","form-action 'none'","object-src 'none'"
].join('; ')
assets['index.html']=assets['index.html']
  .replace('<meta charset="utf-8">','<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="'+policy+'">\n<meta name="referrer" content="no-referrer">')
  .replace('<title>ContestPulse</title>', '<title>ContestPulse</title>\n<meta name="description" content="Track Codeforces verdicts, friends and overall standings on one live contest dashboard.">')
  .replace(/<!-- local-connection:start -->[\s\S]*?<!-- local-connection:end -->/,
    '<p>Only connect on a site you trust. This tab signs requests to Codeforces. Your API key and signature go to Codeforces. Your secret stays in memory until you disconnect or reload.</p>')
  .replace('ContestPulse &nbsp; / &nbsp; Codeforces','ContestPulse · Independent Codeforces dashboard')

assets['_headers']=[
  '/*',
  "  Content-Security-Policy: "+policy+"; frame-ancestors 'none'",
  '  Referrer-Policy: no-referrer',
  '  X-Content-Type-Options: nosniff',
  '  X-Frame-Options: DENY',
  '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()',
  '  Cache-Control: public, max-age=0, must-revalidate',''
].join('\n')

// Version the complete module graph together, including nested imports.
const version=createHash('sha256').update(JSON.stringify(assets)).digest('hex').slice(0,12)
for(const [name,source] of Object.entries(assets)){
  if(/node:|\/api\/(?:connect|forget|resolve)|Windows encryption|localhost:|127\.0\.0\.1|\.mjs'/.test(source))
    throw Error('Unexpected desktop dependency in '+name)
  if(name.endsWith('.js')||name==='index.html')
    assets[name]=source.replace(/(['"])\.\/([\w-]+\.(?:js|svg|css))\1/g,(match,q,file)=>{
      if(!Object.hasOwn(assets,file))throw Error('Missing dependency '+file)
      return q+'./'+file+'?v='+version+q
    })
}

await mkdir(dir,{recursive:true})
if((await lstat(dir)).isSymbolicLink())throw Error('Refusing a linked output folder')
for(const entry of await readdir(dir,{withFileTypes:true})){
  if(!entry.isFile()||!Object.hasOwn(assets,entry.name))throw Error('Unexpected file in dist. Check '+entry.name+' before building.')
}
for(const [file,source] of Object.entries(assets))await writeFile(new URL(file,dir),source)
console.log('Built '+Object.keys(assets).length+' static files in dist · '+version)

if(process.argv.includes('--zip')){
  const path=fileURLToPath(new URL('ContestPulse-public.zip',root))
  if(process.platform==='win32'){
    execFileSync('tar.exe',['-a','-cf',path,...Object.keys(assets)],{cwd:fileURLToPath(dir)})
  }else{
    execFileSync('zip',['-q','-FS',path,...Object.keys(assets)],{cwd:fileURLToPath(dir)})
  }
  console.log('Wrote '+path)
}
