import {PROVIDER_LIMIT} from './server/ai/provider-slots.js'

export const limits=Object.freeze({session:1,project:3,server:4,provider:PROVIDER_LIMIT})

export function blocked(jobs,job){
  let session=0,project=0,server=0
  for(const other of jobs){
    if(other.status!=='실행 중')continue
    server++
    if(other.projectId!==job.projectId)continue
    if(other.session===job.session)session++
    if(!other.chat)project++
  }
  if(session>=limits.session)return 'session'
  if(!job.chat&&project>=limits.project)return 'project'
  return server>=limits.server?'server':null
}
