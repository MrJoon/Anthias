import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {translate} from '../public/language.js'
import {HANGUL} from './screen-text.js'
import {windows} from './screen-language-windows.js'

// These walks take long, so they are spread over three files that run at the same time:
// this one, screen-language-states.test.js and screen-language-ko.test.js.
windows('en')

// Messages that need a failure or a rare state never appear in the walks above, so they are read from the source.
test('화면 코드의 한국어 문장에는 모두 영어판이 있다',()=>{
  const ENGLISH=/[eE]nglish\(\)|\b[iI]ntroEnglish\b|\ben\s*\?|lang ?===? ?'en'|\blocal\(|\bt\('|['"]: ?['"][A-Z]|\btr\('[^']*',\s*'/
  // Instructions for an AI, not text for a person. sw.js is left out because the server sends every push in the reader's language.
  const FOR_AI=['답변 맨 끝 줄에 직전 결과에 대한 사용자의 반응을','앞 답변의 허점과 빠진 고려를 검토해 줘.']
  const missing=[]
  let sentences=0
  for(const file of readdirSync('public').filter(name=>name.endsWith('.js')&&!['language.js','sw.js'].includes(name))){
    const source=readFileSync('public/'+file,'utf8'),lines=source.split('\n')
    lines.forEach((line,i)=>{
      if(/^\s*\/\//.test(line))return
      for(const m of line.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)){
        const text=(m[1]??m[2]).trim()
        if(!HANGUL.test(text)||!/[.?!…]$/.test(text)||/\+ ?$/.test(line.slice(0,m.index))||/^·/.test(text)||FOR_AI.some(start=>text.startsWith(start)))continue
        sentences++
        if(!HANGUL.test(translate(text).replace(/\/(?:토의|검토)/g,'')))continue
        // The English half can stand on the same line or just above, or in the file's own word list.
        if(ENGLISH.test(lines.slice(Math.max(0,i-3),i+1).join('\n'))||source.includes('"'+text+'": "'))continue
        missing.push(file+':'+(i+1)+' '+text)
      }
    })
  }
  assert.ok(sentences>=300,String(sentences))
  assert.deepEqual(missing,[])
})
