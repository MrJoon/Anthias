import {parentPort,workerData} from 'node:worker_threads'
import {fileURLToPath} from 'node:url'

// The library touches these browser drawing classes while loading. Reading text never uses them,
// so empty ones stand in for its optional native canvas package.
for(const name of ['DOMMatrix','ImageData','Path2D'])globalThis[name]??=class{}

// The library reads these folders with fs and requires a trailing '/', which Windows also accepts.
const folder=name=>fileURLToPath(new URL('../../'+name+'/',import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))).replaceAll('\\','/')

async function extract({data,maxPages,maxChars}){
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf=await getDocument({
    data,verbosity:0,isEvalSupported:false,useSystemFonts:false,useWasm:false,
    // Korean, Japanese and Chinese fonts often name a predefined CMap instead of embedding one.
    cMapUrl:folder('cmaps'),cMapPacked:true,standardFontDataUrl:folder('standard_fonts')
  }).promise
  // Also leave encrypted files with an empty open password as files only.
  if((await pdf.getMetadata()).info.EncryptFilterName)return ''
  const last=Math.min(pdf.numPages,maxPages),texts=[]
  for(let n=1;n<=last;n++){
    const page=await pdf.getPage(n)
    const {items}=await page.getTextContent()
    const text=items.map(item=>(item.str??'')+(item.hasEOL?'\n':'')).join('')
      .replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim()
    if(text){
      // Avoid cloning unbounded decompressed text back to the server.
      if(texts.length)maxChars-=2
      for(const char of text)if(--maxChars<0)return {tooLong:true}
      texts.push(text)
    }
    page.cleanup()
  }
  if(texts.length&&last<pdf.numPages)texts.push(`[전체 ${pdf.numPages}쪽 중 앞 ${last}쪽의 글만 담았습니다]`)
  return texts.join('\n\n')
}

let text=''
try{text=await extract(workerData)}catch{}
parentPort.postMessage(text)
