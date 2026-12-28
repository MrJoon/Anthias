import {inflateRawSync} from 'node:zlib'

// Text from Office Open XML, OpenDocument and HWPX files, which are ZIP archives of XML.
// Most AI CLIs cannot open these, so a Talk passes their text along with the file itself.
const PARTS=[
  [/\.docx$/i,name=>name==='word/document.xml'||/^word\/(footnotes|endnotes)\.xml$/.test(name)],
  [/\.pptx$/i,name=>/^ppt\/slides\/slide\d+\.xml$/.test(name)],
  // Sheets hold numbers and indexes into the shared strings, which alone would read as noise.
  [/\.xlsx$/i,name=>name==='xl/sharedStrings.xml'],
  [/\.(odt|odp|ods)$/i,name=>name==='content.xml'],
  [/\.hwpx$/i,name=>/^Contents\/section\d+\.xml$/.test(name)]
]
const MAX_ENTRIES=4000,MAX_OUTPUT=20*1024*1024
// slide2.xml comes before slide10.xml.
const byPage=(a,b)=>{
  const key=name=>/^(.*?)(\d*)\.xml$/.exec(name)
  const [,pa,na]=key(a.name),[,pb,nb]=key(b.name)
  return pa.localeCompare(pb)||Number(na||0)-Number(nb||0)
}

export const officeKind=name=>PARTS.some(([pattern])=>pattern.test(name))

function entries(bytes){
  // The end-of-central-directory record sits in the last 64 KiB.
  let end=-1
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break}
  if(end<0)return []
  const count=bytes.readUInt16LE(end+10),list=[]
  let at=bytes.readUInt32LE(end+16)
  for(let n=0;n<Math.min(count,MAX_ENTRIES)&&at+46<=bytes.length;n++){
    if(bytes.readUInt32LE(at)!==0x02014b50)break
    const method=bytes.readUInt16LE(at+10),size=bytes.readUInt32LE(at+20)
    const nameLength=bytes.readUInt16LE(at+28),extra=bytes.readUInt16LE(at+30),comment=bytes.readUInt16LE(at+32)
    const local=bytes.readUInt32LE(at+42)
    list.push({name:bytes.toString('utf8',at+46,at+46+nameLength),method,size,local})
    at+=46+nameLength+extra+comment
  }
  return list
}

function read(bytes,{method,size,local},budget){
  if(bytes.readUInt32LE(local)!==0x04034b50)return ''
  const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28)
  const data=bytes.subarray(start,start+size)
  const out=method===0?data:method===8?inflateRawSync(data,{maxOutputLength:budget}):null
  return out?out.toString('utf8'):''
}

const ENTITIES={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}
function plain(xml){
  return xml
    .replace(/<(w:tab|hp:tab)\b[^>]*\/>/g,'\t')
    .replace(/<\/(w:p|a:p|text:p|text:h|hp:p|si|row)>|<(w:br|a:br|text:line-break)\b[^>]*\/>/g,'\n')
    .replace(/<\/(c|table:table-cell)>/g,'\t')
    .replace(/<[^>]+>/g,'')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi,(m,code)=>code[0]==='#'
      ?String.fromCodePoint(code[1].toLowerCase()==='x'?parseInt(code.slice(2),16):Number(code.slice(1)))
      :ENTITIES[code]??m)
    .replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim()
}

// Returns the text, or '' when the file has none or is not such an archive.
export function officeText(name,bytes){
  const match=PARTS.find(([pattern])=>pattern.test(name))
  if(!match)return ''
  try{
    let budget=MAX_OUTPUT
    const parts=entries(bytes).filter(entry=>match[1](entry.name)).sort(byPage)
    const texts=[]
    for(const part of parts){
      const xml=read(bytes,part,budget)
      budget-=Buffer.byteLength(xml)
      if(budget<=0)break
      const text=plain(xml)
      if(text)texts.push(text)
    }
    return texts.join('\n\n')
  }catch{return ''}
}
