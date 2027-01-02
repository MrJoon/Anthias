import {homedir} from 'node:os'
import {maskSecrets,redact} from '../memory/session-memory.js'

const MAX_INPUT_CHARS=8000
const MAX_SUMMARY_CHARS=140
const MAX_SENTENCES=2
const MIN_SECOND_SENTENCE_ROOM=12

const NON_ANSWER_ROLES=new Set(['계획','검토','재검토','채점','평가','user'])
const TALK_CHECK='합의 확인'

const EXTRA_SECRETS=[
  /\b(?:github_pat_|glpat-|npm_)[A-Za-z0-9_-]{10,}/g,
  /\bBasic\s+[A-Za-z0-9+/=]{12,}/gi,
  /\b(?:private[_-]?key|access[_-]?key|credential|auth[_-]?token)(\s*[:=]\s*)\S+/gi
]

const INTERNAL_TAG=/\[(?:결정|동의|이견|합의|합의됨|논의\s*필요|충족|미충족|미확인|해결|쟁점|미해결|남은\s*일|리스크|중간\s*생략|제외)\]/g
const FILE_URL=/\bfile:\/\/[^\s"'<>)\]]+/gi
const HTTP_URL=/\bhttps?:\/\/[^\s"'<>)\]]+/gi
const EMAIL=/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g
const WINDOWS_ABS=/(?<![A-Za-z0-9_])[A-Za-z]:[\\/][^\s"'`,;)\]]*/g
const UNC_ABS=/\\\\[^\s"'`,;)\]]+/g
const TILDE_PATH=/(?<![A-Za-z0-9_])~[\\/][^\s"'`,;)\]]*/g
const UNIX_ABS=/(?<=^|[\s(\["'`:=])(?:\/(?:Users|home|tmp|var|etc|opt|usr|private|Volumes|System|Applications|root|srv|mnt|media|proc|dev|bin|sbin)(?:\/[^\s"'`,;)\]]*)?|\/[A-Za-z0-9._@-]+\/[^\s"'`,;)\]]*)/g
const REL_PATH=/(?<=^|[\s(\["'`])(?:\.{1,2}[\\/][^\s"'`,;)\]]+|[A-Za-z0-9._-]+(?:[\\/][A-Za-z0-9._-]+)+)/g

const DATE_LIKE=/^\d{2,4}\/\d{1,2}(?:\/\d{1,2})?$/
const FILE_EXT=/\.[A-Za-z0-9]{1,10}$/
const COMMAND_LINE=/^(?:\$\s+\S|(?:npm|npx|yarn|pnpm|node|git|cd|ls|cat|grep|rg|curl|wget|python3?|pytest|cargo|go|make|docker|kubectl|brew|pip3?|chmod|chown|mkdir|rm|cp|mv|echo|export|source|bash|sh|zsh)\s+\S)/i
const TABLE_SEP=/^\|?[\s:-]+\|[\s|:-]*$/
const HORIZONTAL_RULE=/^(?:[-*_]\s*){3,}$/
const HEADING=/^#{1,6}\s+/
const LIST_ITEM=/^(?:[-*+•]|\d+[.)])\s+(.*)$/

const FILLER_KO=/^(?:(?:네|예|알겠습니다|알겠어요|확인했습니다|확인했어요|완료했습니다|완료했어요|처리했습니다|처리했어요|수정했습니다|수정했어요|반영했습니다|반영했어요|끝났습니다|끝냈습니다|마쳤습니다)|(?:(?:네|예|알겠습니다|알겠어요)[,.]?\s*)?(?:요청하신\s*)?(?:작업|내용|사항|수정|변경|처리)(?:을|를|이|가)?\s*(?:모두\s*)?(?:완료|처리|수정|반영|진행|마무리|끝냈|마쳤)(?:했습니다|했어요|하였습니다|됐습니다|되었습니다)|(?:다음과\s*같이|아래와\s*같이)\s*(?:작업|수정|변경|처리|반영|진행)(?:했습니다|했어요|하였습니다)|(?:변경|수정|작업)\s*(?:사항|내용|결과)(?:은|는)?\s*(?:다음과\s*같습니다|아래와\s*같습니다))$/
const FILLER_EN=/^(?:(?:yes|ok|okay|sure|got it|understood|done|all done|completed|finished)|(?:i(?:'ve| have)\s+)?(?:completed|finished|done|applied|made)\s+(?:all\s+)?(?:the\s+)?(?:requested\s+)?(?:task|work|changes|updates?|fixes?)|here(?:'s| is| are)\s+(?:a\s+)?(?:summary|what (?:i |was )?(?:changed|done|updated)))$/i

const graphemeSegmenter=typeof Intl!=='undefined'&&typeof Intl.Segmenter==='function'
  ?new Intl.Segmenter(undefined,{granularity:'grapheme'})
  :null

function graphemes(text){
  if(graphemeSegmenter)return Array.from(graphemeSegmenter.segment(text),s=>s.segment)
  return Array.from(text)
}

function escapeRegExp(text){
  return text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
}

function maskHomeVariants(text){
  const home=homedir()
  if(!home||home.length<=1)return text
  const variants=new Set([home,home.replaceAll('\\','/')])
  let out=text
  for(const item of [...variants].sort((a,b)=>b.length-a.length)){
    out=out.replace(new RegExp(escapeRegExp(item)+'(?:[\\\\/][^\\s"\'`,;)\\]]*)?(?![A-Za-z0-9_-])','g'),' ')
  }
  return out
}

function stripSecretsAndPaths(text){
  let out=maskSecrets(redact(maskHomeVariants(text)))
  for(const re of EXTRA_SECRETS)out=out.replace(re,'[비공개]')
  // Convert markdown links before stripping raw URLs so link labels stay readable.
  out=out.replace(/!\[[^\]]*\]\([^)]*\)/g,' ')
  out=out.replace(/\[([^\]]+)\]\([^)]*\)/g,'$1')
  out=out.replace(FILE_URL,' ')
  out=out.replace(HTTP_URL,' ')
  out=out.replace(EMAIL,' ')
  out=out.replace(WINDOWS_ABS,' ')
  out=out.replace(UNC_ABS,' ')
  out=out.replace(TILDE_PATH,' ')
  out=out.replace(UNIX_ABS,' ')
  out=out.replace(REL_PATH,match=>{
    // Dates and lists of names such as HTML/CSS/JS are words, not paths.
    if(DATE_LIKE.test(match)||/^[A-Z0-9]+(?:\/[A-Z0-9]+)+$/.test(match))return match
    const cleaned=match.replace(/[:#][A-Za-z0-9:_-]+$/,'')
    const segments=cleaned.split(/[\\/]/).filter(Boolean)
    if(segments.length<2)return match
    const base=segments.at(-1)||''
    const isDotRel=match.startsWith('./')||match.startsWith('../')||match.startsWith('.\\')||match.startsWith('..\\')
    if(!isDotRel&&!FILE_EXT.test(base)&&segments.length<3)return match
    return base
  })
  return out
}

function stripInlineMarkdown(text){
  let out=text
  out=out.replace(INTERNAL_TAG,' ')
  out=out.replace(/`([^`\r\n]+)`/g,'$1')
  out=out.replace(/\*\*([^*\r\n]+)\*\*/g,'$1')
  out=out.replace(/__([^_\r\n]+)__/g,'$1')
  out=out.replace(/~~([^~\r\n]+)~~/g,'$1')
  out=out.replace(/(?<![A-Za-z0-9])\*([^*\r\n]+)\*(?![A-Za-z0-9])/g,'$1')
  out=out.replace(/(?<![A-Za-z0-9])_([^_\r\n]+)_(?![A-Za-z0-9])/g,'$1')
  return out
}

function neutralizeChatSyntax(text){
  let out=text
  // Remove angle-bracket mentions used by Slack, Discord and Google Chat.
  out=out.replace(/<[!@#][^>\r\n]{0,80}>/g,' ')
  out=out.replace(/<users\/[^>\r\n]{0,80}>/gi,' ')
  // Break @mentions (@everyone, @here, @channel, @user) without changing readable prose.
  out=out.replace(/@(?=[A-Za-z0-9_\u00C0-\u024F\uAC00-\uD7A3])/g,'@\u200B')
  // Strip remaining formatting characters that chat apps interpret as code/bold/italic.
  out=out.replace(/[`*]/g,'')
  out=out.replace(/_/g,' ')
  out=out.replace(/[\x00-\x1f\x7f]+/g,' ')
  return out.replace(/\s+/g,' ').trim()
}

function isCommandOnlyLine(rawTrimmed){
  if(!rawTrimmed)return true
  if(/^`[^`]+`$/.test(rawTrimmed))return true
  if(COMMAND_LINE.test(rawTrimmed)&&!/[가-힣]/.test(rawTrimmed)&&!/[.!?]\s+[A-Z]/.test(rawTrimmed))return true
  return false
}

function hasMeaningfulText(text){
  if(!text)return false
  const withoutMasks=text
    .replaceAll('[비공개]',' ')
    .replace(/\b(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|credential)\s*[:=]?\s*/gi,' ')
    .replace(/[\s\p{P}\p{S}\u200B]+/gu,'')
  return withoutMasks.length>=2
}

function isFillerSentence(text){
  const norm=text.replace(/[.!?。！？:：\s]+$/,'').replace(/\s+/g,' ').trim()
  if(!norm)return true
  return FILLER_KO.test(norm)||FILLER_EN.test(norm)
}

function splitSentences(text){
  if(!text)return []
  return text
    .split(/(?<=[.!?。！？])(?:\s+|$)/)
    .map(part=>part.trim())
    .filter(Boolean)
}

function extractCandidates(raw){
  const lines=raw.split(/\r?\n/)
  const proseChunks=[]
  const listChunks=[]
  let inFence=false
  let fenceChar=''
  let inPem=false

  for(const rawLine of lines){
    const trimmed=rawLine.trim()
    if(inPem){
      if(/^-----END [A-Z0-9 ]+-----/.test(trimmed))inPem=false
      continue
    }
    if(/^-----BEGIN [A-Z0-9 ]+-----/.test(trimmed)){
      inPem=true
      continue
    }
    const fenceMatch=trimmed.match(/^(`{3,}|~{3,})/)
    if(fenceMatch){
      if(!inFence){
        inFence=true
        fenceChar=fenceMatch[1][0]
      }else if(fenceMatch[1][0]===fenceChar){
        inFence=false
        fenceChar=''
      }
      continue
    }
    if(inFence)continue
    if(!trimmed)continue
    if(HORIZONTAL_RULE.test(trimmed))continue
    if(TABLE_SEP.test(trimmed))continue
    if(trimmed.startsWith('|')&&trimmed.endsWith('|'))continue
    if(/^<!--[\s\S]*-->$/.test(trimmed))continue

    const unquoted=trimmed.replace(/^>+\s*/,'').trim()
    if(!unquoted)continue
    if(HEADING.test(unquoted))continue
    if(isCommandOnlyLine(unquoted))continue

    const listMatch=unquoted.match(LIST_ITEM)
    if(listMatch){
      const item=listMatch[1].trim()
      if(item&&!isCommandOnlyLine(item))listChunks.push(item)
      continue
    }
    proseChunks.push(unquoted)
  }

  const cleanChunks=chunks=>chunks
    .flatMap(chunk=>splitSentences(neutralizeChatSyntax(stripInlineMarkdown(stripSecretsAndPaths(chunk)))))
    .filter(hasMeaningfulText)

  return {prose:cleanChunks(proseChunks),list:cleanChunks(listChunks)}
}

function clipGraphemes(text,max=MAX_SUMMARY_CHARS){
  if(text.length<=max)return text
  let out=''
  for(const seg of graphemes(text)){
    if(out.length+seg.length>max-1)break
    out+=seg
  }
  return out.replace(/[\s\u200B]+$/,'')+'…'
}

function pickSentences(candidates){
  if(!candidates.length)return ''
  let start=0
  while(start<candidates.length-1&&isFillerSentence(candidates[start]))start++
  const picked=candidates.slice(start,start+MAX_SENTENCES)
  const first=picked[0]
  if(!first)return ''
  if(first.length>MAX_SUMMARY_CHARS)return clipGraphemes(first,MAX_SUMMARY_CHARS)
  if(picked.length===1)return first
  const combined=first+' '+picked[1]
  if(combined.length<=MAX_SUMMARY_CHARS)return combined
  if(MAX_SUMMARY_CHARS-first.length<MIN_SECOND_SENTENCE_ROOM)return first
  return clipGraphemes(combined,MAX_SUMMARY_CHARS)
}

// Picks the last completed development/answer step (never planning, review, scoring or user turns).
export function finalAnswerText(job){
  if(!job||typeof job!=='object'||!Array.isArray(job.steps))return ''
  const completed=job.steps.filter(s=>s&&s.status==='완료'&&typeof s.text==='string'&&s.text.trim()&&s.talkPart!==TALK_CHECK)
  if(!completed.length)return ''
  if(job.mode==='Discuss'){
    const consensus=completed.findLast(s=>s.role==='합의')
    if(consensus)return consensus.text
  }
  const step=completed.findLast(s=>!NON_ANSWER_ROLES.has(s.role))
  return step?step.text:''
}

export function summarizeAnswer(text){
  if(typeof text!=='string'||!text.trim())return ''
  const bounded=text.length>MAX_INPUT_CHARS?text.slice(0,MAX_INPUT_CHARS):text
  const {prose,list}=extractCandidates(bounded)
  const substantiveProse=prose.filter(s=>!isFillerSentence(s))
  if(substantiveProse.length)return pickSentences(prose)
  if(list.length)return pickSentences(list)
  return pickSentences(prose)
}

export function resultSummary(job){
  return summarizeAnswer(finalAnswerText(job))
}
