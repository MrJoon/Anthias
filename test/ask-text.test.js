import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'

async function page(lang='ko'){
  const dom=new JSDOM(`<!doctype html><html lang="${lang}"><body></body></html>`)
  globalThis.document=dom.window.document
  globalThis.window=dom.window
  const module=await import('../public/ask-text.js?'+Math.random())
  return {dom,...module}
}

test('askText returns the typed value and removes its dialog',async()=>{
  const {dom,askText}=await page()
  const answer=askText('표시 이름','old')
  const input=dom.window.document.querySelector('dialog.ask-text input')
  assert.equal(input.value,'old')
  input.value='새 이름'
  dom.window.document.querySelector('dialog.ask-text form').dispatchEvent(new dom.window.Event('submit',{cancelable:true}))
  assert.equal(await answer,'새 이름')
  assert.equal(dom.window.document.querySelector('dialog.ask-text'),null)
  dom.window.close()
})

test('askText resolves null when cancelled and shows English buttons in English',async()=>{
  const {dom,askText}=await page('en')
  const answer=askText('Display name')
  const buttons=[...dom.window.document.querySelectorAll('dialog.ask-text button')].map(b=>b.textContent)
  assert.deepEqual(buttons,['Cancel','OK'])
  dom.window.document.querySelector('dialog.ask-text button.light').click()
  assert.equal(await answer,null)
  dom.window.close()
})

test('askFolder uses the desktop folder picker when the app provides one',async()=>{
  const {dom,askFolder}=await page()
  globalThis.anthiasDesktop={pickFolder:async()=>'/Users/me/project'}
  try{
    assert.equal(await askFolder('경로'),'/Users/me/project')
    assert.equal(dom.window.document.querySelector('dialog'),null)
  }finally{delete globalThis.anthiasDesktop;dom.window.close()}
})
