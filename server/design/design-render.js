import sanitize from 'sanitize-html'
import postcss from 'postcss'
import tailwind from 'tailwindcss'
import {capture} from '../projects/delivery.js'

// Generated screens are untrusted. Only render a static subset in a new,
// offline browser. Never load a provider's JavaScript or Tailwind config.
export function staticMarkup(source){
  if(typeof source!=='string'||source.length>300000)throw Error('screen size')
  return sanitize(source,{
    allowedTags:[...sanitize.defaults.allowedTags,'main','header','footer','button','label','progress','span','section','input'],
    allowedAttributes:{'*':['class','style','placeholder','value','max','aria-label']},
    allowedStyles:{'*':Object.fromEntries(['color','background-color','font-size','font-weight','border-radius','margin','padding','width','height','display','gap','text-align','flex-direction','align-items','justify-content'].map(key=>[key,[/^[a-z0-9# .%,-]{1,60}$/i]]))},
    disallowedTagsMode:'discard',nonTextTags:['style','script','textarea','noscript','iframe','object','template','title']
  })
}
export function tokens(config=''){
  const result={}
  for(const key of ['colors','spacing','borderRadius','fontSize']){
    const part=config.slice(0,50000).split(key+':')[1]?.split('\n      },')[0]||''
    result[key]={}
    for(const [,name,value] of part.matchAll(/^\s*['"]([a-zA-Z][\w-]{0,45})['"]:\s*\[?['"](#[a-f\d]{3,8}|\d{1,4}(?:\.\d+)?(?:px|rem))['"]/gim)){
      if(!Object.hasOwn(Object.prototype,name))result[key][name]=value
    }
  }
  return result
}
export async function previewDocument(markup,theme=tokens()){
  const classes=new Set()
  for(const [,v] of markup.matchAll(/class="([^"]+)"/g)){
    for(const token of v.split(/\s+/))if(classes.size<500&&/^[\w:/.-]{1,60}$/.test(token))classes.add(token)
  }
  const config={theme:{extend:theme},content:[{raw:[...classes].join(' '),extension:'html'}],darkMode:'class'}
  const {css}=await postcss([tailwind(config)]).process('@tailwind base;@tailwind components;@tailwind utilities;',{from:undefined})
  return '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><meta name="viewport" content="width=device-width"><style>'+css+'body{color:'+(theme.colors['on-surface']||'#151922')+';background:'+(theme.colors.surface||'white')+';font:16px system-ui}.material-symbols-outlined{font-size:0}.material-symbols-outlined:after{content:"•";font-size:16px}</style>'+markup
}
export async function renderDesign(markup,device,theme){
  const document=await previewDocument(markup,theme)
  return (await capture(null,device==='MOBILE'?'mobile':'desktop',[],{},'design',document)).image
}
