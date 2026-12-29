import test from 'node:test'
import assert from 'node:assert/strict'
import {readdirSync,readFileSync} from 'node:fs'

// The page loads these before sign-in; a file left out answers 401 and the app never starts.
test('every page script and stylesheet is served without sign-in',()=>{
  const routes=readFileSync(new URL('../server/app.js',import.meta.url),'utf8')
  const files=readdirSync(new URL('../public/',import.meta.url)).filter(name=>/\.(js|css)$/.test(name))
  const missing=files.filter(name=>!routes.includes("'"+name+"'")&&!routes.includes("'/"+name+"'"))
  assert.deepEqual(missing,[])
})
