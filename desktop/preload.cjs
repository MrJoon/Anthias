const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('setup',{
  check:()=>ipcRenderer.invoke('check'),
  install:name=>ipcRenderer.invoke('install',name),
  guide:name=>ipcRenderer.invoke('guide',name),
  login:name=>ipcRenderer.invoke('login',name),
  test:name=>ipcRenderer.invoke('test',name),
  start:()=>ipcRenderer.invoke('start'),
  language:()=>ipcRenderer.invoke('language'),
  setLanguage:language=>ipcRenderer.invoke('setLanguage',language),
  remoteOnStart:()=>ipcRenderer.invoke('remoteOnStart'),
  setRemoteOnStart:on=>ipcRenderer.invoke('setRemoteOnStart',on),
  changed:listener=>ipcRenderer.on('changed',()=>listener()),
  log:listener=>ipcRenderer.on('log',(_,text)=>listener(text))
})
