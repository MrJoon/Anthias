import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)))

// Fenced blocks and inline code are not links or headings. Line count stays the same for messages.
function prose(text){
  let fence=null
  return text.split('\n').map(line=>{
    const mark=/^\s*(?:>\s*)*(`{3,}|~{3,})/.exec(line)?.[1]
    if(fence){
      if(mark&&mark[0]===fence[0]&&mark.length>=fence.length)fence=null
      return ''
    }
    if(mark){fence=mark;return ''}
    return line
  })
}
const withoutCode=line=>line.replace(/(`+)(?!`).*?[^`]\1(?!`)/g,'')

// GitHub's heading ids: lower case, punctuation removed, spaces to hyphens, repeats numbered.
function slug(heading){
  return heading.replace(/!?\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/<[^>]+>/g,'').trim().toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu,'').replace(/ /g,'-')
}
function anchors(text){
  const ids=new Set(),seen=new Map()
  for(const line of prose(text)){
    const heading=/^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/.exec(line)?.[1]
    if(heading!==undefined){
      const base=slug(heading)
      let n=seen.get(base)??0,id=n?`${base}-${n}`:base
      while(ids.has(id))id=`${base}-${++n}`
      seen.set(base,n+1)
      ids.add(id)
    }
    for(const m of withoutCode(line).matchAll(/<[a-z][^>]*\s(?:id|name)=["']([^"']+)["']/gi))ids.add(m[1])
  }
  return ids
}
function links(text){
  const out=[]
  prose(text).forEach((raw,i)=>{
    const line=withoutCode(raw)
    const add=url=>out.push({url:url.replace(/^<|>$/g,''),line:i+1})
    for(const m of line.matchAll(/\]\(\s*(<[^>]*>|(?:[^\s()]|\([^\s()]*\))+)(?:\s+["'(][^)]*)?\s*\)/g))add(m[1])
    for(const m of line.matchAll(/<[a-z][^>]*\s(?:href|src)=["']([^"']+)["']/gi))add(m[1])
    const definition=/^ {0,3}\[[^\]]+\]:\s*(\S+)/.exec(line)
    if(definition)add(definition[1])
  })
  return out
}
// `files` maps repository paths to a function that reads them, so case mismatches fail on macOS too.
function broken(files){
  const names=new Set(files.keys()),cache=new Map()
  const dirs=new Set(['.'])
  for(const name of names)for(let d=path.posix.dirname(name);d!=='.';d=path.posix.dirname(d))dirs.add(d)
  const idsOf=name=>cache.get(name)??cache.set(name,anchors(files.get(name)())).get(name)
  const problems=[]
  for(const name of names){
    if(!name.endsWith('.md'))continue
    for(const {url,line} of links(files.get(name)())){
      if(/^[a-z][a-z\d+.-]*:|^\/\//i.test(url))continue
      const at=`${name}:${line} ${url}`
      let file,anchor
      try{
        const [p,...rest]=url.split('#')
        file=decodeURIComponent(p.split('?')[0]).normalize('NFC')
        anchor=decodeURIComponent(rest.join('#')).normalize('NFC')
      }catch{problems.push(at+' (bad encoding)');continue}
      const target=!file?name:file.startsWith('/')?path.posix.normalize(file.slice(1)||'.')
        :path.posix.normalize(path.posix.join(path.posix.dirname(name),file)).replace(/(.)\/$/,'$1')
      if(!names.has(target)&&!dirs.has(target)){problems.push(at+' (no such file)');continue}
      if(anchor&&target.endsWith('.md')&&!idsOf(target).has(anchor))problems.push(at+' (no such heading)')
    }
  }
  return problems
}
function repositoryFiles(){
  // Tracked and new files, without ignored ones such as node_modules or task copies.
  const out=execFileSync('git',['ls-files','-co','--exclude-standard','-z'],{cwd:root,encoding:'utf8',maxBuffer:64*1024*1024})
  return new Map(out.split('\0').filter(f=>f&&fs.existsSync(path.join(root,f)))
    .map(f=>[f.normalize('NFC'),()=>fs.readFileSync(path.join(root,f),'utf8')]))
}
const pages=dir=>fs.readdirSync(path.join(root,dir)).filter(f=>f.endsWith('.md')).sort()
const read=(...p)=>fs.readFileSync(path.join(root,...p),'utf8')

test('heading ids follow GitHub rules',()=>{
  assert.equal(slug('토의(Talk)'),'토의talk')
  assert.equal(slug('선택 기능 · 웹훅 접속 알림과 인증'),'선택-기능--웹훅-접속-알림과-인증')
  assert.equal(slug('`npm test` & [checks](x.md)'),'npm-test--checks')
  assert.deepEqual([...anchors('# A\n## A\n```sh\n# not a heading\n```\n<a id="old"></a>\n')],['a','a-1','old'])
})

test('missing files, headings and wrong letter case are reported',()=>{
  const files=new Map(Object.entries({
    'a.md':'# One\n[ok](docs/b.md#two) [dir](docs/) [self](#one) [web](https://example.com/x.md)\n`[code](no.md)`\n[x](docs/B.md) [y](docs/b.md#three)\n<img src="no.png">\n[z]: gone.md\n',
    'docs/b.md':'## Two\n[up](../a.md#one)\n'
  }).map(([k,v])=>[k,()=>v]))
  assert.deepEqual(broken(files),['a.md:4 docs/B.md (no such file)','a.md:4 docs/b.md#three (no such heading)',
    'a.md:5 no.png (no such file)','a.md:6 gone.md (no such file)'])
})

test('every relative link and anchor in the documentation exists',t=>{
  let files
  try{files=repositoryFiles()}catch{return t.skip('git file list is not available')}
  assert.ok(files.has('docs/guide.md'))
  assert.deepEqual(broken(files),[])
})

// English is the default for the README and guide, with Korean in .ko.md.
// Specs and verification notes keep Korean in .md and English in .en.md.
const guides=()=>['README.md','docs/guide.md',...pages('docs/guide').filter(f=>!f.endsWith('.ko.md')).map(f=>'docs/guide/'+f)]
const korean=page=>page.replace(/\.md$/,'.ko.md')
const paired=page=>/^docs\/(spec\/|verification|design-review|ARCHITECTURE)/.test(page)
const language=page=>{
  if(paired(page))return page.endsWith('.en.md')?'en':'ko'
  if(/^(README|docs\/guide)(\/[^/]+)?(\.ko)?\.md$/.test(page))return page.endsWith('.ko.md')?'ko':'en'
}
// Heading levels with the number of list items and table rows below each one.
function outline(text){
  const out=[]
  for(const line of prose(text)){
    const level=/^(#{1,6})\s/.exec(line)?.[1].length
    if(level)out.push({level,items:0,rows:0})
    else if(!out.length)continue
    else if(/^\s*(?:[-*]|\d+\.)\s/.test(line))out.at(-1).items++
    else if(line.startsWith('|'))out.at(-1).rows++
  }
  return out
}

test('guide and spec pages exist in Korean and English',()=>{
  for(const [dir,suffix] of [['docs/guide','.ko.md'],['docs/spec','.en.md']]){
    const all=pages(dir),other=all.filter(f=>f.endsWith(suffix)),main=all.filter(f=>!f.endsWith(suffix))
    assert.ok(main.length)
    assert.deepEqual(other.map(f=>f.replace(suffix,'.md')).sort(),main,dir)
  }
  assert.ok(!pages('docs/guide').some(f=>f.endsWith('.en.md')))
})

test('the README and guide are in English by default, with the same outline in Korean',()=>{
  for(const page of guides()){
    const en=read(page),ko=read(korean(page))
    assert.doesNotMatch(/^# (.*)$/m.exec(en)?.[1]??'',/[가-힣]/,page)
    assert.deepEqual(outline(en),outline(ko),page)
  }
})

test('pages link to pages in the same language, except for the language switch',()=>{
  assert.equal(language('README.md'),'en')
  assert.equal(language('docs/guide/work.ko.md'),'ko')
  assert.equal(language('docs/spec/talk.md'),'ko')
  assert.equal(language('CHANGELOG.md'),undefined)
  const specs=pages('docs/spec').map(f=>'docs/spec/'+f)
  for(const page of [...guides(),...guides().map(korean),...specs,'docs/verification.md','docs/verification.en.md','docs/ARCHITECTURE.md','docs/ARCHITECTURE.en.md']){
    const base=f=>f.replace(/\.(?:ko|en)\.md$/,'.md')
    let switched=false
    for(const {url,line} of links(read(page))){
      if(/^[a-z][a-z\d+.-]*:|^#/i.test(url))continue
      const target=path.posix.join(path.posix.dirname(page),url.split('#')[0])
      if(target!==page&&base(target)===base(page))switched=true
      else assert.ok([undefined,language(page)].includes(language(target)),`${page}:${line} ${url} is in the other language`)
    }
    assert.ok(switched,`${page} has no link to its other language`)
  }
})

test('contents pages link every guide and spec page',()=>{
  for(const [dir,prefix,toc] of [
    ['docs/guide','guide/',f=>f.endsWith('.ko.md')?'docs/guide.ko.md':'docs/guide.md'],
    ['docs/spec','',f=>f.endsWith('.en.md')?'docs/spec/README.en.md':'docs/spec/README.md']]){
    for(const page of pages(dir)){
      if(page.startsWith('README'))continue
      assert.ok(read(toc(page)).includes(`](${prefix}${page})`),`${toc(page)} does not link ${page}`)
    }
  }
})

test('every spec page keeps the agreed sections',()=>{
  const ko=['목적','현재 동작','합의된 결정과 이유','바꾸면 안 되는 것','관련 코드 파일','관련 테스트','확인하지 못한 것']
  const en=['Purpose','Current behavior','Agreed decisions and reasons','What must not change','Related code','Related tests','Not yet verified']
  for(const page of pages('docs/spec')){
    if(page.startsWith('README'))continue
    const found=[...read('docs/spec',page).matchAll(/^## (.*)$/gm)].map(m=>m[1])
    assert.deepEqual(found,page.endsWith('.en.md')?en:ko,page)
  }
})
