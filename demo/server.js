// Answers the requests of the real UI from memory. Nothing here talks to a network or an AI.
import {createSample,sampleDiff,sampleFile,sampleFiles} from './sample-data.js'

const REPLY_MS=1200
export const NOTICE={ko:'데모에서는 실행하지 않습니다. 설치한 앱에서 사용할 수 있습니다.',en:'This does not run in the demo. It works in the installed app.'}
const REPLY={
  ko:'이 화면은 데모라서 AI가 연결되어 있지 않습니다. 메시지는 어디에도 보내지 않았습니다.\n\n앱을 내려받아 AI를 연결하면 이 자리에 실제 답과 결과가 나옵니다.',
  en:'This is a demo, so no AI is connected. Your message was not sent anywhere.\n\nDownload the app and connect an AI to get real answers and results here.'
}
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}})
const newId=()=>globalThis.crypto?.randomUUID?.()??'00000000-0000-4000-9000-'+Math.random().toString().slice(2,14).padEnd(12,'0')

// Made-up pictures for the before and after block, drawn here so the demo needs no image files.
function screenPicture(path){
  const [,when,device]=/\/(before|after)-(desktop|mobile)-/.exec(path)
  const [w,h]=device==='mobile'?[390,844]:[1280,800],after=when==='after'
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#f3f5f7"/>`+
    `<rect x="24" y="24" width="${w-48}" height="120" rx="16" fill="#fff"/><text x="48" y="96" font-family="sans-serif" font-size="32" fill="#1b2430">Cart total</text>`+
    `<rect x="24" y="168" width="${w-48}" height="${after?200:140}" rx="16" fill="#fff"/><text x="48" y="230" font-family="sans-serif" font-size="26" fill="#4b5563">Subtotal $40 · Coupon −$5</text>`+
    (after?`<text x="48" y="300" font-family="sans-serif" font-size="26" fill="#0c6b3c">Shipping $3 (not discounted)</text>`:'')+
    `<rect x="24" y="${after?400:340}" width="${Math.min(w-48,320)}" height="64" rx="14" fill="${after?'#1060d0':'#9aa5b1'}"/>`+
    `<text x="48" y="${after?442:382}" font-family="sans-serif" font-size="26" fill="#fff">${after?'Pay $38':'Pay $35'}</text></svg>`
  return new Response(svg,{headers:{'content-type':'image/svg+xml'}})
}
export function createDemoServer({ko=false,notify=()=>{},now=Date.now}={}){
  const sample=createSample({ko,now:now()}),lang=ko?'ko':'en',requests=new Map()
  const find=id=>sample.jobs.find(job=>job.id===id)
  // Canned replies finish on the next poll after a short wait, without a timer of their own.
  function settle(){
    for(const job of sample.jobs)if(job.replyAt&&job.replyAt<=now()){
      job.status='완료';job.finished=now()
      Object.assign(job.steps[0],{status:'완료',text:REPLY[lang],finished:job.finished})
      delete job.replyAt
    }
  }
  function accept(body){
    const at=now(),name=['Claude','Codex','Gemini','Grok'].includes(body.mode)?body.mode:'Claude'
    const job={id:newId(),projectId:sample.projects.some(p=>p.id===body.projectId)?body.projectId:sample.projects[0].id,session:body.session||'기본',
      prompt:String(body.prompt||''),mode:'Auto',effort:'auto',chat:true,date:at,started:at,status:'실행 중',replyAt:at+REPLY_MS,
      steps:[{name,role:'대화',status:'실행 중',text:'',started:at}]}
    sample.jobs.unshift(job)
    if(body.requestId)requests.set(body.requestId,job.id)
    return {id:job.id}
  }
  const refused=()=>{notify(NOTICE[lang]);return json({error:'demo',reason:NOTICE[lang]},503)}

  async function demoFetch(input,init={}){
    if(init.signal?.aborted)throw new DOMException('Aborted','AbortError')
    const url=new URL(typeof input==='string'?input:input.url,'http://demo.invalid'),path=url.pathname
    const headers=new Headers(init.headers),method=(init.method||'GET').toUpperCase()
    settle()
    if(method==='GET'){
      if(path==='/state')return json(sample.state(headers.get('X-Anthias-View')))
      if(path.startsWith('/diff/')){const job=find(path.slice(6));return job?.changed?json(sampleDiff(job)):json({reason:NOTICE[lang]},404)}
      if(/^\/jobs\/[^/]+\/screens\/[a-z]+-[a-z]+-\d\.jpg$/.test(path))return screenPicture(path)
      if(path.startsWith('/jobs/project/')){const job=find(path.slice(14));return job?json({projectId:job.projectId}):json({},404)}
      if(path==='/files')return json(url.searchParams.has('path')?sampleFile(url.searchParams.get('path')):sampleFiles)
      if(path==='/sessions/memory')return json({entry:null,markdown:'',sessions:[]})
      return json({},404)
    }
    let body={}
    try{body=JSON.parse(init.body||'{}')}catch{}
    if(path==='/jobs'&&String(body.prompt||'').trim()&&!body.boardTasks)return json(accept(body))
    if(path==='/request-status')return json({requests:(body.requestIds||[]).map(requestId=>{
      const job=find(requests.get(requestId))
      return {requestId,...(job?{status:job.status==='완료'?'done':'running',jobId:job.id}:{status:'missing'})}
    })})
    if(path==='/talk/preview')return json({participants:['Claude','Codex','Gemini'],excluded:[]})
    return refused()
  }
  return Object.assign(demoFetch,{sample})
}
