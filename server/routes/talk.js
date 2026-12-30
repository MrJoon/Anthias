import {DEPTHS,resolveDepth} from '../../public/depth.js'
import {talkOptions} from '../talk/talk.js'
import {state} from '../state.js'
import {submitJob} from './jobs.js'

export async function handleTalkRoutes(req,reply,ctx,body){
  const {id,external,device,localOrOwner,remote,validDevice,secret,slackSession,remoteDesign,access,identity}=ctx
  const submission={id,external,device,localOrOwner,remote,validDevice,secret,slackSession,remoteDesign,access,identity}
  if(req.url==='/talk/extend'||(req.url==='/talk/preview'&&body.jobId!==undefined)){
    if(remote&&state.current().policy?.allowRemote===false)return reply(403)
    const extension=state.extensionSource(body.jobId)
    if(!extension)return reply(409,{error:'talk_extend',reason:'연장할 수 없는 토의입니다.'})
    if(req.url==='/talk/preview')return reply(200,state.talkPreview(extension,remote))
    return submitJob(reply,submission,extension,undefined,extension.extendOf)
  }
  if(req.url==='/talk/preview'){
    if(remote&&state.current().policy?.allowRemote===false)return reply(403)
    const {prompt='',session='기본',depth=resolveDepth(state.settings)}=body
    const options=talkOptions({...body,mode:'Talk'},state.knownModels)
    if(options.refused)return reply(400,options.refused)
    if(typeof prompt!=='string'||prompt.length>4000||typeof session!=='string'||!session.trim()||session.length>60||
      ![...DEPTHS,'custom'].includes(depth))return reply(400)
    return reply(200,state.talkPreview({...options.fields,prompt:prompt.trim(),session:session.trim(),depth},remote))
  }
  return false
}
