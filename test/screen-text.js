// Finds text in the wrong language on a simulated page. Shared by the screen language and demo tests.
export const HANGUL=/[가-힣]/

// The depth panel is hidden and not filled in for remote connections.
export const SKIP='[data-language],.guide-language,option[lang],script,style,code,pre,#workDepthPanel[hidden]'
// Every text and label below the root, shown or hidden, with the element it belongs to.
export function texts(root){
  const walker=root.ownerDocument.createTreeWalker(root,4),found=[]
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    const text=node.data.trim()
    if(text)found.push([text,node.parentElement])
  }
  for(const node of root.querySelectorAll('[aria-label],[title],[placeholder]'))for(const name of ['aria-label','title','placeholder']){
    const text=node.getAttribute(name)
    if(text)found.push([text,node])
  }
  return found
}

export const place=node=>{const names=[];for(let n=node;n&&names.length<4&&n.tagName!=='BODY';n=n.parentElement)names.unshift(n.tagName.toLowerCase()+(n.id?'#'+n.id:n.className?'.'+String(n.className).split(' ')[0]:''));return names.join('>')}

// Names, model ids, effort levels, paths, formats and the values of the fixture stay as they are in both languages.
// Korean text is checked for English words even when only part of it is English.
const NAMES=/https?:\/\/\S+|[\w.@-]*\/[\w.@/-]+|\b(?:claude|gpt|gemini|grok)-[\w.-]+|\b[\w-]+\.(?:js|json|png|md)\b|\bnode_modules\b|@uploads|\banthias-uploads\b|\bnpm (?:test|run dev|dev)\b|\bllama-3\b|\"origin\"|\bdeploy\.yml\b|\b(?:npm|gh)\b|\bmain(?= 브랜치| [·→])|\d+MB|\b(?:AI|PC|LLM|CLI|API|URL|PWA|README|IP|MCP|OK|HEAD)(?![A-Za-z])|\b(?:Anthias|Claude Code|Claude|Antigravity|Codex|Gemini|Grok|Orca|Cursor|Google Chat|Google|Stitch|Cloudflare|Slack|Discord|Microsoft|Windows|Mac|Spotlight|Ollama|Docker|CI|Teams|Mattermost|Telegram|GitHub|Actions|Git|PR|UI|UX|HTTPS|LTS|Custom|JSON|Node|USD|MCP|AM|PM|Auto|low|medium|high|xhigh|max|demo|docs|phone|tablet|admin|chat$)\b/g
export const wrong={
  en:text=>HANGUL.test(text),
  ko:text=>/[A-Za-z]{2}/.test(text.replace(NAMES,''))
}
