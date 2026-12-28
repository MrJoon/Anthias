import net from 'node:net'

const free=port=>new Promise(resolve=>{
  const probe=net.createServer()
  probe.once('error',()=>resolve(false)).listen(port,'127.0.0.1',()=>probe.close(()=>resolve(true)))
})

// For tests that start a real server. It listens on this port and the next one, and exits if either is taken,
// so both are checked first. The range stays below 49152, where macOS and Windows hand out temporary ports.
export async function freePort(){
  let port
  for(let i=0;i<50;i++){
    port=20000+Math.floor(Math.random()*14500)*2
    if(await free(port)&&await free(port+1))break
  }
  return port
}
