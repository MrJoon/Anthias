// Serves the built demo on this computer under /Anthias/, the same sub-path as GitHub Pages.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {build,site} from './build.mjs'

const TYPES={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}
export const BASE='/Anthias/'
export function serve({port=0,dir=site}={}){
  const server=http.createServer((req,res)=>{
    const end=(code,head)=>{res.writeHead(code,head);res.end()}
    let name
    try{name=decodeURIComponent(new URL(req.url,'http://localhost').pathname)}catch{return end(400)}
    if(name==='/'||name===BASE.slice(0,-1))return end(302,{Location:BASE})
    const file=path.join(dir,name.startsWith(BASE)?name.slice(BASE.length)||'index.html':'missing')
    if(!name.startsWith(BASE)||!file.startsWith(dir+path.sep))return end(404)
    fs.readFile(file,(error,data)=>{
      if(error)return end(404)
      res.writeHead(200,{'Content-Type':(TYPES[path.extname(file)]||'application/octet-stream')+(/\.(png)$/.test(file)?'':'; charset=utf-8'),'Cache-Control':'no-store'})
      res.end(data)
    })
  })
  return new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(port,'127.0.0.1',()=>resolve({server,url:'http://127.0.0.1:'+server.address().port+BASE}))
  })
}
if(process.argv[1]&&fs.realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  build()
  const {url}=await serve({port:Number(process.env.PORT)||4173})
  console.log('Demo: '+url+'  (Ctrl+C to stop)')
}
