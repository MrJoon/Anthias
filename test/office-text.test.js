import test from 'node:test'
import assert from 'node:assert/strict'
import {deflateRawSync} from 'node:zlib'
import {officeText,officeKind} from '../server/files/office-text.js'

// A minimal ZIP: each entry stored or deflated, with a central directory.
function zip(files){
  const locals=[],central=[]
  let offset=0
  for(const [name,text,deflate=true] of files){
    const raw=Buffer.from(text),data=deflate?deflateRawSync(raw):raw,nameBytes=Buffer.from(name)
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(deflate?8:0,8)
    local.writeUInt32LE(data.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(nameBytes.length,26)
    const dir=Buffer.alloc(46);dir.writeUInt32LE(0x02014b50,0);dir.writeUInt16LE(deflate?8:0,10)
    dir.writeUInt32LE(data.length,20);dir.writeUInt32LE(raw.length,24);dir.writeUInt16LE(nameBytes.length,28);dir.writeUInt32LE(offset,42)
    locals.push(local,nameBytes,data);central.push(dir,nameBytes)
    offset+=30+nameBytes.length+data.length
  }
  const cd=Buffer.concat(central),end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10)
  end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16)
  return Buffer.concat([...locals,cd,end])
}

test('Word, PowerPoint, Excel, OpenDocument, HWPX 파일에서 본문을 순서대로 뽑는다',()=>{
  const docx=zip([['word/document.xml','<w:document><w:body><w:p><w:r><w:t>첫 줄 &amp; 기호</w:t></w:r></w:p><w:p><w:r><w:t>둘째</w:t></w:r><w:tab/><w:r><w:t>칸</w:t></w:r></w:p></w:body></w:document>'],['word/styles.xml','<w:t>스타일</w:t>']])
  assert.equal(officeText('메모.docx',docx),'첫 줄 & 기호\n둘째\t칸')
  const pptx=zip([['ppt/slides/slide10.xml','<a:p><a:t>열번째</a:t></a:p>'],['ppt/slides/slide2.xml','<a:p><a:t>두번째</a:t></a:p>',false]])
  assert.equal(officeText('발표.PPTX',pptx),'두번째\n\n열번째')
  assert.equal(officeText('표.xlsx',zip([['xl/sharedStrings.xml','<sst><si><t>이름</t></si><si><t>점수</t></si></sst>']])),'이름\n점수')
  assert.equal(officeText('문서.odt',zip([['content.xml','<text:p>오픈 문서 &#xAC00;</text:p>']])),'오픈 문서 가')
  assert.equal(officeText('한글.hwpx',zip([['Contents/section0.xml','<hp:p><hp:t>한글 본문</hp:t></hp:p>']])),'한글 본문')
  assert.ok(officeKind('a.docx')&&!officeKind('a.pdf'))
})

test('ZIP이 아니거나 망가진 파일, 다른 형식은 빈 글을 돌려준다',()=>{
  assert.equal(officeText('a.docx',Buffer.from('not a zip')),'')
  assert.equal(officeText('a.pdf',Buffer.from('%PDF-1.7')),'')
  const broken=zip([['word/document.xml','<w:t>x</w:t>']])
  broken.fill(0,0,4)
  assert.equal(officeText('a.docx',broken),'')
})
