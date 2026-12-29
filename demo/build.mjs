// Writes the public demo to dist/demo: a copy of public/ that works under a sub-path, plus the demo files.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

export const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const site=path.join(root,'dist','demo')
const SCRIPTS=['entry.js','server.js','sample-data.js','demo.css']
// Same rules as the real server, except that the demo may not connect to anything at all.
const POLICY="default-src 'self'; connect-src 'none'; worker-src 'none'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'"

function swap(text,from,to){
  if(!text.includes(from))throw Error('The demo build did not find: '+from)
  return text.replace(from,()=>to)
}
export function build(out=site){
  const pub=path.join(root,'public')
  // The service worker is left out: the demo must not install one.
  const names=fs.readdirSync(pub).filter(name=>name!=='sw.js')
  // '/app.js' and the like become './app.js'. Only names that exist in public/ are touched.
  const absolute=new RegExp('(["\'])/('+names.map(name=>name.replace(/\W/g,'\\$&')).join('|')+')\\1','g')
  fs.rmSync(out,{recursive:true,force:true})
  fs.mkdirSync(path.join(out,'demo'),{recursive:true})
  fs.mkdirSync(path.join(out,'server','ai'),{recursive:true})
  for(const name of names){
    if(!/\.(html|js|css|webmanifest)$/.test(name)){fs.copyFileSync(path.join(pub,name),path.join(out,name));continue}
    let text=fs.readFileSync(path.join(pub,name),'utf8').replace(absolute,'$1./$2$1')
    if(name==='manifest.webmanifest')text=text.replace(/("(?:id|start_url|scope)": )"\/"/g,'$1"./"')
    if(name==='index.html'){
      text=swap(text,'<meta charset="utf-8">',`<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`)
      // Module scripts run in order, so the sample data is in place before the app starts.
      text=swap(text,'<script type="module" src="./app.js">','<script type="module" src="./demo/entry.js"></script><script type="module" src="./app.js">')
      text=swap(text,'</head>','<link rel="stylesheet" href="./demo/demo.css"></head>')
    }
    fs.writeFileSync(path.join(out,name),text)
  }
  for(const name of SCRIPTS)fs.copyFileSync(path.join(root,'demo',name),path.join(out,'demo',name))
  // The dashboard's numbers come from the same code as on the server. It only depends on public/routing.js.
  const metrics=fs.readFileSync(path.join(root,'server','ai','metrics.js'),'utf8')
  fs.writeFileSync(path.join(out,'server','ai','metrics.js'),swap(metrics,"'../../public/routing.js'","'../../routing.js'"))
  return out
}
if(process.argv[1]&&fs.realpathSync(process.argv[1])===fileURLToPath(import.meta.url))console.log('Demo built: '+path.relative(process.cwd(),build()))
