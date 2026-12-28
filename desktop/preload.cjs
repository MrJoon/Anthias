const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('setup',{
  check:()=>ipcRenderer.invoke('check'),
  install:name=>ipcRenderer.invoke('install',name),
  login:name=>ipcRenderer.invoke('login',name),
  test:name=>ipcRenderer.invoke('test',name),
  start:()=>ipcRenderer.invoke('start'),
  log:listener=>ipcRenderer.on('log',(_,text)=>listener(text))
})
