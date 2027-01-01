// Made-up data for the public demo, in the shape of GET /state. No real person, project, address or key.
// Korean pages get Korean text and English pages get English text, as if the same person had written it.
import {metrics} from '../server/ai/metrics.js'

const MINUTE=60000,HOUR=60*MINUTE,DAY=24*HOUR
export const SHOP='demo-shop',BLOG='demo-blog'
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
export const JOBS={running:id(1),fix:id(2),ready:id(3),done:id(4),question:id(5),older:id(6),blog:id(7)}

const MODELS={Claude:'claude-opus-5-6',Codex:'gpt-6.2-sol',Gemini:'gemini-4-neon',Grok:'grok-5'}
const usage=(input,output,cached,usd)=>({input,output,cached,write:0,reasoning:Math.round(output/4),usd})
const verdict=(status,item,reason)=>({status,item,reason})
const tests=(count,seconds)=>({ok:true,checked:3,tests:{ran:true,ok:true,reason:'passed',durationMs:seconds*1000,output:'ℹ pass '+count}})

function jobs(ko,now){
  const say=(a,b)=>ko?a:b
  const step=(name,role,from,to,text,used)=>({name,role,status:'완료',text,model:MODELS[name],effort:'medium',started:now-from*MINUTE,finished:now-to*MINUTE,usage:used})
  const job=(key,session,prompt,ago,more)=>({id:JOBS[key],projectId:SHOP,session,prompt,mode:'Auto',effort:'auto',depth:'standard',date:now-ago*MINUTE,started:now-ago*MINUTE,steps:[],...more})
  const work={status:'완료',changed:true,baseCommit:'3f9c2ab',category:'ui'}
  return [
    job('running',say('상품 검색','Product search'),say('상품 이름으로 찾는 검색창을 목록 위에 넣어 줘.','Add a search box above the product list that finds products by name.'),4,{
      status:'실행 중',category:'ui',steps:[
        step('Codex','개발',4,1,say('목록 위에 검색창을 넣고, 입력할 때마다 상품 이름으로 걸러지게 했습니다.','I added the search box above the list. It filters products by name as you type.'),usage(38200,4100,21000,.21)),
        {name:'Claude',role:'검토',status:'실행 중',text:'',model:MODELS.Claude,effort:'medium',started:now-MINUTE}
      ]}),
    job('ready',say('장바구니 합계','Cart total'),say('할인 쿠폰을 쓰면 장바구니 합계가 틀려요. 고치고 테스트도 넣어 줘.','The cart total is wrong when a coupon is used. Fix it and add tests.'),26,{
      ...work,category:'debug',finished:now-14*MINUTE,validation:tests(48,12),
      quality:{evidence:{verdicts:[
        verdict('충족',say('쿠폰 할인 후 합계가 맞음','The total is right after a coupon'),say('할인을 배송비보다 먼저 계산합니다.','The discount is applied before shipping.')),
        verdict('충족',say('테스트 추가','Tests added'),say('쿠폰이 없을 때와 두 장일 때를 확인합니다.','They cover no coupon and two coupons.'))]}},
      steps:[
        step('Codex','개발',26,18,say(
          '쿠폰을 쓰면 배송비까지 할인되던 문제를 고쳤습니다.\n\n- 상품 금액에만 할인을 적용한 뒤 배송비를 더합니다.\n- 쿠폰이 없을 때, 한 장일 때, 두 장일 때의 테스트를 넣었습니다.',
          'The coupon was also discounting the shipping fee. I fixed that.\n\n- The discount now applies to the products only, and shipping is added afterwards.\n- New tests cover no coupon, one coupon and two coupons.'),usage(52400,6300,31000,.34)),
        step('Claude','검토',18,14,say('요구사항 두 가지를 모두 만족합니다.','Both requirements are met.'),usage(24100,1500,12000,.17))
      ]}),
    job('fix',say('로그인 화면','Sign-in page'),say('로그인 화면을 휴대폰에서도 쓰기 편하게 바꿔 줘.','Make the sign-in page easy to use on a phone.'),95,{
      ...work,finished:now-80*MINUTE,validation:tests(45,11),
      quality:{evidence:{verdicts:[
        verdict('충족',say('좁은 화면에서 한 줄로 배치','One column on narrow screens'),say('375픽셀 너비에서 확인했습니다.','Checked at 375 pixels wide.')),
        verdict('미충족',say('버튼 크기','Button size'),say('비밀번호 찾기 버튼이 누르기에 작습니다.','The button for a forgotten password is too small to tap.')),
        verdict('미충족',say('오류 안내','Error message'),say('비밀번호가 틀렸을 때 안내가 화면 밖에 나옵니다.','The message for a wrong password appears off screen.'))]}},
      steps:[
        step('Gemini','개발',95,86,say('입력칸과 버튼을 한 줄로 배치하고 글자를 키웠습니다.','I put the fields and buttons in one column and made the text larger.'),usage(41800,5200,18000,.12)),
        step('Codex','검토',86,80,say('두 가지를 더 고쳐야 합니다.','Two things still need fixing.'),usage(19800,1700,9000,.11))
      ]}),
    job('done',say('주문 내역','Order history'),say('주문 내역을 날짜순으로 정렬해 줘.','Sort the order history by date.'),300,{
      ...work,finished:now-291*MINUTE,applied:now-285*MINUTE,validation:tests(44,10),
      quality:{evidence:{verdicts:[verdict('충족',say('최근 주문이 먼저 나옴','Newest orders come first'),say('정렬 순서를 테스트로 확인했습니다.','A test checks the order.'))]}},
      steps:[
        step('Claude','개발',300,295,say('최근 주문이 맨 위에 오도록 정렬했습니다.','The newest order is now at the top.'),usage(21500,1900,11000,.14)),
        step('Gemini','검토',295,291,say('요구사항을 만족합니다.','The requirement is met.'),usage(14200,700,6000,.04))
      ]}),
    job('question',say('배포 질문','Release question'),say('배포하기 전에 무엇을 확인하면 좋을까?','What should I check before a release?'),1500,{
      chat:true,status:'완료',finished:now-1499*MINUTE,steps:[step('Claude','대화',1500,1499,say(
        '세 가지만 확인하세요.\n\n1. 테스트가 모두 통과하는지\n2. 새 설정값이 서버에 들어 있는지\n3. 문제가 생기면 이전 버전으로 돌아갈 방법이 있는지',
        'Check three things.\n\n1. All tests pass.\n2. New settings are on the server.\n3. You can go back to the previous version if something breaks.'),usage(3200,260,1500,.02))]}),
    job('older',say('상품 사진','Product photos'),say('상품 사진이 천천히 열려요. 빠르게 해 줘.','Product photos load slowly. Make them faster.'),2900,{
      ...work,finished:now-2880*MINUTE,applied:now-2870*MINUTE,validation:tests(41,9),
      quality:{evidence:{verdicts:[verdict('충족',say('작은 사진 먼저 표시','Small photos load first'),say('목록에서는 작은 사진만 불러옵니다.','The list only loads small photos.'))]}},
      steps:[
        step('Codex','개발',2900,2889,say('목록에서는 작은 사진을 쓰고, 화면에 보일 때만 불러옵니다.','The list uses small photos and loads them only when they are on screen.'),usage(33600,3800,17000,.19)),
        step('Claude','검토',2889,2880,say('요구사항을 만족합니다.','The requirement is met.'),usage(17500,900,8000,.12))
      ]}),
    {...job('blog',say('첫 화면 글','Home page text'),say('첫 화면 소개 글을 짧게 다듬어 줘.','Shorten the introduction on the home page.'),4400,{
      ...work,category:'docs',finished:now-4395*MINUTE,applied:now-4390*MINUTE,validation:{ok:true,checked:1,tests:{ran:false,ok:null,reason:'not_enabled'}},
      steps:[step('Gemini','개발',4400,4395,say('소개 글을 세 문장으로 줄였습니다.','The introduction is now three sentences.'),usage(9800,600,4000,.03))]}),projectId:BLOG}
  ].sort((a,b)=>b.date-a.date)
}

const two=n=>String(n).padStart(2,'0')
const dayKey=d=>d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())
// Per-day token counts for four weeks. The week totals are the sums of the same days.
function localUsage(now){
  const today=new Date(now),at=back=>new Date(today.getFullYear(),today.getMonth(),today.getDate()-back)
  const sinceMonday=(today.getDay()+6)%7
  const plan=[['Claude',MODELS.Claude,182000,96000],['Claude','claude-sonnet-5-6',0,64000],['Codex',MODELS.Codex,154000,41000],
    ['Gemini',MODELS.Gemini,88000,12000],['Grok',MODELS.Grok,26000,9000]]
  const wave=(row,back)=>.55+((back*7+row*5)%10)/11
  const cell=(anthias,direct)=>({total:anthias+direct,anthias,direct,cached:Math.round((anthias+direct)*.45)})
  const one=(row,back)=>back<0?null:cell(Math.round(plan[row][2]*wave(row,back)),Math.round(plan[row][3]*wave(row+3,back)))
  const add=cells=>{const list=cells.filter(Boolean);return list.length?cell(list.reduce((n,c)=>n+c.anthias,0),list.reduce((n,c)=>n+c.direct,0)):null}
  const backs=[6,5,4,3,2,1,0],mondays=[3,2,1,0].map(week=>sinceMonday+week*7)
  return {scannedAt:now-2*MINUTE,days:backs.map(back=>dayKey(at(back))),weeks:mondays.map(back=>dayKey(at(back))),
    sources:Object.fromEntries(Object.keys(MODELS).map(name=>[name,{status:'ok'}])),
    models:plan.map(([name,model],row)=>({name,model,daily:backs.map(back=>one(row,back)),
      weekly:mondays.map(monday=>add(backs.map((_,i)=>one(row,monday-i))))}))}
}

export function createSample({ko=false,now=Date.now()}={}){
  const all=jobs(ko,now),usageByModel=localUsage(now)
  const projects=[{id:SHOP,name:'sample-shop',root:'/Users/demo/projects/sample-shop',favorite:true},{id:BLOG,name:'sample-blog',root:'/Users/demo/projects/sample-blog'}]
  const names=['Claude','Codex','Gemini','Grok']
  const busy=job=>job.status==='실행 중'
  // Newest first, like the server.
  function state(projectId){
    const project=projects.find(p=>p.id===projectId)||projects[0]
    const rows=all.filter(job=>job.projectId===project.id)
    return {
      bootId:'demo',remote:false,canRestart:false,restart:null,projectId:project.id,project:project.name,defaultProjectId:SHOP,projects,
      sourceDirty:{count:0,files:[]},creationFolder:'/Users/demo/projects',creationMode:'ask',
      projectSummary:projects.map(({id,name})=>{
        const own=all.filter(job=>job.projectId===id)
        return {id,name,running:own.filter(busy).length,active:own.filter(busy).length,attention:own.filter(job=>job.changed&&!job.applied).length,
          applied:own.filter(job=>job.applied).length,periods:metrics(own,now).periods}
      }),
      available:names,order:['Codex','Claude','Gemini','Grok'],
      commands:{Claude:[{name:'code-review',description:'Review the current changes for bugs'},{name:'dataviz',description:'Design a clear chart'},{name:'security-review'}],Codex:[{name:'release-notes',description:'Write release notes'}]},
      providers:names.map(name=>({name,installed:true,enabled:true,ready:true,status:'사용 가능',canTest:true})),
      cliUpdates:[['Claude','2.1.358','2.1.360'],['Codex','0.180.0','0.180.0'],['Gemini','1.6.6',null],['Grok','2.0.25','2.0.25']].map(([name,version,latest])=>
        ({name,version,latest,updateAvailable:name==='Claude',managedBy:null,updating:false,lastError:null})),cliUpdatesBlocked:'',
      quota:{
        Claude:{five:72,fiveResetAt:now+2*HOUR,week:58,weekResetAt:now+3*DAY},
        Codex:{five:41,fiveResetAt:now+HOUR+20*MINUTE,week:66,weekResetAt:now+5*DAY},
        Gemini:{five:18,fiveResetAt:now+3*HOUR,week:83,weekResetAt:now+6*DAY},
        Grok:{planRemaining:77,planResetAt:now+12*DAY}
      },
      checkedAt:now-MINUTE,quotaReasons:{},reserve:{Claude:0,Codex:0,Gemini:0,Grok:0},recoveryFloor:{},paused:{},
      quotaTrend:Object.fromEntries([['Claude',72],['Codex',41],['Gemini',18]].map(([name,left])=>
        [name,{series:[5,4,3,2,1,0].map(h=>[now-h*HOUR,Math.min(100,left+h*6)]),projection:null}])),
      localUsage:usageByModel,metrics:metrics(rows,now),allMetrics:metrics(all,now),
      savings:{observed:Object.fromEntries(names.map(name=>[name,{five:{seen:0,count:0},week:{seen:0,count:0}}])),results:{},plan:{seen:0,count:0}},
      routingPolicy:{auto:true,fallback:true,crossReview:true,strategy:'balanced',weights:{},excluded:[],remoteExcluded:[],queueExcluded:[]},
      depth:'standard',effort:'auto',limitAction:'ask',otherChats:true,screenCheck:true,preferred:{},stats:{},mainChat:null,threads:{},
      tunnel:{installed:true,state:'stopped',url:''},slack:{registered:false,sessions:0,mode:'off',alerts:false},devices:[],
      hub:{roles:{},memory:'',board:[],timers:[],plugins:[],audit:[]},
      jobs:rows
    }
  }
  return {ko,projects,jobs:all,state}
}

const DIFF=`diff --git a/src/cart.js b/src/cart.js
--- a/src/cart.js
+++ b/src/cart.js
@@ -12,5 +12,6 @@
 export function cartTotal(items, coupons, shipping) {
   const products = items.reduce((sum, item) => sum + item.price * item.count, 0)
-  const total = products + shipping
-  return coupons.reduce((sum, coupon) => sum * (1 - coupon.rate), total)
+  const discounted = coupons.reduce((sum, coupon) => sum * (1 - coupon.rate), products)
+  // Coupons never lower the shipping fee.
+  return Math.round(discounted) + shipping
 }
`
export const sampleDiff=job=>({hash:'demo',diff:DIFF,sourceBranch:'main',source:{clean:true,moved:false},validation:job.validation,quality:job.quality,
  files:[{path:'src/cart.js',added:3,deleted:2},{path:'test/cart.test.js',added:34,deleted:0}]})
export const sampleFiles={branch:'main',branches:['main'],changes:[],files:['README.md','package.json','src/cart.js','src/orders.js','src/search.js','src/sign-in.js','test/cart.test.js']}
export const sampleFile=path=>({path,text:path==='src/cart.js'?DIFF.split('\n').filter(line=>/^[ +](?!\+)/.test(line)).map(line=>line.slice(1)).join('\n'):'// sample-shop · '+path+'\n'})
