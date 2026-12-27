import {deflateSync} from 'node:zlib'

const LATIN='<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'
// Not embedded and without ToUnicode, so the text is readable only through the library's CMap files.
const KOREAN='<</Type/Font/Subtype/Type0/BaseFont/HYSMyeongJo-Medium/Encoding/KSCms-UHC-H/DescendantFonts['+
  '<</Type/Font/Subtype/CIDFontType0/BaseFont/HYSMyeongJo-Medium/CIDSystemInfo<</Registry(Adobe)/Ordering(Korea1)/Supplement 1>>/DW 1000'+
  '/FontDescriptor<</Type/FontDescriptor/FontName/HYSMyeongJo-Medium/Flags 6/FontBBox[0 -148 1001 880]/ItalicAngle 0/Ascent 880/Descent -148/CapHeight 880/StemV 80>>>>]>>'

// One page per content stream. Objects 1 to 3 are the catalog, page tree and font.
export function pdf(pages,{font=LATIN,trailer=''}={}){
  const objects=['<</Type/Catalog/Pages 2 0 R>>',`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_,i)=>4+i*2+' 0 R').join(' ')}]>>`,font]
  pages.forEach((content,i)=>{
    const data=deflateSync(content)
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5+i*2} 0 R>>`)
    objects.push(Buffer.concat([Buffer.from(`<</Length ${data.length}/Filter/FlateDecode>>\nstream\n`),data,Buffer.from('\nendstream')]))
  })
  const parts=[Buffer.from('%PDF-1.7\n')],offsets=[]
  let size=parts[0].length
  const add=part=>{part=Buffer.from(part);parts.push(part);size+=part.length}
  objects.forEach((body,i)=>{offsets.push(size);add(`${i+1} 0 obj\n`);add(body);add('\nendobj\n')})
  const xref=size
  add(`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(at=>String(at).padStart(10,'0')+' 00000 n \n').join(''))
  add(`trailer\n<</Size ${objects.length+1}/Root 1 0 R${trailer}>>\nstartxref\n${xref}\n%%EOF\n`)
  return Buffer.concat(parts)
}

export function koreanPdf(){
  // "한글본문" in the KSCms-UHC-H encoding. There is no Unicode text in this PDF.
  return pdf(['BT /F1 12 Tf 72 700 Td <c7d1b1dbbabbb9ae> Tj ET'],{font:KOREAN})
}
