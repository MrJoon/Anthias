import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const root=path.dirname(fileURLToPath(import.meta.url))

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

test('guide and spec pages exist in Korean and English',()=>{
  // The Korean counterparts of these two are docs/start-ko.md and docs/remote.md.
  const elsewhere={'docs/guide':['remote.en.md','start.en.md'],'docs/spec':[]}
  for(const [dir,only] of Object.entries(elsewhere)){
    const all=pages(dir),en=all.filter(f=>f.endsWith('.en.md')&&!only.includes(f)),ko=all.filter(f=>!f.endsWith('.en.md'))
    assert.ok(ko.length)
    assert.deepEqual(en.map(f=>f.replace('.en.md','.md')),ko,dir)
  }
})

test('contents pages link every guide and spec page',()=>{
  for(const [index,dir,prefix] of [['docs/guide.md','docs/guide','guide/'],['docs/spec/README.md','docs/spec','']]){
    const en=index==='docs/guide.md'?'docs/guide-en.md':'docs/spec/README.en.md'
    for(const page of pages(dir)){
      if(page.startsWith('README'))continue
      const toc=page.endsWith('.en.md')?en:index
      assert.ok(read(toc).includes(`](${prefix}${page})`),`${toc} does not link ${page}`)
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
