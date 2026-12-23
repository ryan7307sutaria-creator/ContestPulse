import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export async function preview(root=new URL('dist/',import.meta.url)) {
  const rules=(await readFile(new URL('_headers',root),'utf8')).split(/\r?\n/).slice(1)
  const headers=Object.fromEntries(rules.filter(line=>line.includes(': ')).map(line=>{
    const at=line.indexOf(': ')
    return [line.slice(0,at).trim(),line.slice(at+2)]
  }))
  const mime={js:'text/javascript',css:'text/css',svg:'image/svg+xml',html:'text/html'}
  return createServer(async(req,res)=>{
    try{
      const path=new URL(req.url,'http://localhost').pathname
      const name=path==='/'?'index.html':path.slice(1)
      if(!/^[\w-]+\.(js|html|svg|css)$/.test(name)||req.method!=='GET')return res.writeHead(404).end()
      const data=await readFile(new URL(name,root))
      res.writeHead(200,{...headers,'Content-Type':mime[name.split('.').pop()]+'; charset=utf-8'})
      res.end(data)
    }catch{res.writeHead(404).end()}
  })
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const server=await preview()
  const port=Number(process.env.PORT||4318)
  server.listen(port,'127.0.0.1',()=>console.log('Public build preview · http://127.0.0.1:'+port))
}
