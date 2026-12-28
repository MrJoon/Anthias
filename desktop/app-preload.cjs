const {contextBridge,ipcRenderer}=require('electron')
// Only the folder picker. The main process checks that the request comes from the local workspace page.
contextBridge.exposeInMainWorld('anthiasDesktop',{
  pickFolder:()=>ipcRenderer.invoke('pickFolder')
})
