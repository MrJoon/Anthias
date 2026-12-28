import test from 'node:test'
import assert from 'node:assert/strict'
import {pdf,koreanPdf} from './pdf-fixture.js'
import {pdfText} from '../server/files/pdf-text.js'

const line=text=>`BT /F1 12 Tf 72 700 Td (${text}) Tj ET`

test('영문 PDF에서 줄과 쪽 순서대로 글을 뽑고 원본 바이트는 그대로 둔다',async()=>{
  const bytes=pdf(['BT /F1 12 Tf 72 700 Td (Hello PDF) Tj 0 -20 Td (Second line) Tj ET',line('Page two')]),before=Buffer.from(bytes)
  assert.equal(await pdfText(bytes),'Hello PDF\nSecond line\n\nPage two')
  assert.deepEqual(bytes,before)
})

test('한국어 CID 폰트의 글을 CMap으로 읽는다',async()=>{
  const bytes=koreanPdf()
  assert.equal(await pdfText(bytes,{maxChars:4}),'한글본문')
  assert.deepEqual(await pdfText(bytes,{maxChars:3}),{tooLong:true})
})

test('글 없는 PDF, 암호 PDF, 손상 파일은 빈 글을 돌려준다',async()=>{
  assert.equal(await pdfText(pdf(['0 0 100 100 re f'])),'')
  // The password check values match no empty password, so the file cannot be opened without one.
  const key='5a'.repeat(32)
  assert.equal(await pdfText(pdf([line('Secret')],{trailer:`/ID[<${'01'.repeat(16)}><${'01'.repeat(16)}>]/Encrypt<</Filter/Standard/V 1/R 2/P -4/O<${key}>/U<${key}>>>`})),'')
  assert.equal(await pdfText(Buffer.from('%PDF-1.7\nbroken')),'')
  assert.equal(await pdfText(Buffer.alloc(0)),'')
})

test('시간 상한을 넘으면 서버를 막지 않고 빈 글로 끝난다',async()=>{
  const heavy=pdf(['BT /F1 12 Tf 72 700 Td '+'(slow) Tj 0 -1 Td '.repeat(3_000_000)+'ET'])
  let ticks=0
  const timer=setInterval(()=>ticks++,20),started=performance.now()
  const text=await pdfText(heavy,{timeout:500})
  clearInterval(timer)
  assert.equal(text,'')
  const elapsed=performance.now()-started
  assert.ok(elapsed>=450,'시간 상한 전에 끝남: '+elapsed)
  assert.ok(elapsed<5000,'시간 상한을 지키지 않음: '+elapsed)
  assert.ok(ticks>=5,'이벤트 루프가 막힘: '+ticks)
})

test('쪽 상한에서 자르고 본문 끝에 표시한다',async()=>{
  const bytes=pdf([line('One'),line('Two'),line('Three')])
  assert.equal(await pdfText(bytes,{maxPages:2}),'One\n\nTwo\n\n[전체 3쪽 중 앞 2쪽의 글만 담았습니다]')
  assert.equal(await pdfText(bytes,{maxPages:3}),'One\n\nTwo\n\nThree')
  const pages=Array.from({length:201},(_,i)=>line('Page '+(i+1)))
  const text=await pdfText(pdf(pages))
  assert.match(text,/Page 200\n\n\[전체 201쪽 중 앞 200쪽의 글만 담았습니다\]$/)
  assert.doesNotMatch(text,/Page 201/)
})
