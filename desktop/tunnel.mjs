// Only the desktop process owns cloudflared. Each new server asks for the
// current snapshot and forwards Settings actions through its private IPC pipe.
export function tunnelHost(tunnel){
  let server
  function publish(){
    if(server?.connected)server.send({tunnel:tunnel.status()},()=>{})
  }
  function attach(child){
    server=child
    child.on('message',async ({action,id})=>{
      if(server!==child||!['status','start','stop','refresh','install'].includes(action))return
      const result=tunnel[action]()
      publish()
      const tunnelState=await result
      if(child.connected)child.send({id,tunnel:tunnelState},()=>{})
      publish()
    })
    child.once('disconnect',()=>{if(server===child)server=null})
  }
  return {attach,publish,close:()=>tunnel.stop()}
}

export function tunnelClient(channel,target){
  let state={target,installed:false,installable:false,installing:false,guide:'',state:'stopped',url:'',startedAt:null,error:''}
  let sequence=0
  const pending=new Map()
  channel.on('message',message=>{
    if(!message?.tunnel)return
    state=message.tunnel
    pending.get(message.id)?.(state)
    pending.delete(message.id)
  })
  channel.once('disconnect',()=>{
    for(const resolve of pending.values())resolve(state)
    pending.clear()
    channel.emit('SIGTERM')
  })
  function request(action){
    return new Promise(resolve=>{
      const id=++sequence
      pending.set(id,resolve)
      channel.send({action,id},error=>{
        if(error&&pending.delete(id))resolve(state)
      })
    })
  }
  void request('status')
  return {
    status:()=>state,
    start:()=>request('start'),
    stop:()=>request('stop'),
    refresh:()=>request('refresh'),
    install:()=>request('install'),
    close(){}
  }
}
