import {today,actors,change,view,sample} from './campus-model.mjs';

export function project(m,payload) {
  // The existing learner demonstration is a single, fixed synthetic family.
  const room=m.rooms.find(r=>r.id==='r0'&&r.teacher==='t0'&&r.branch==='dc');
  if(!room)return payload;
  const sid='s0n0';
  for(const group of room.classes) for(const course of group.courses) {
    for(const [index,lesson] of course.lessons.entries()) for(const [date,record] of Object.entries(lesson.days)) {
      if(record.studentIds&&!record.studentIds.includes(sid))continue;
      const past=!group.ids.includes(sid)&&record.departed?.[sid];
      if(!group.ids.includes(sid)&&!past)continue;
      const entry=past?{...record,notices:past.notices?record.notices.slice(-past.notices):[],
        videos:past.videos?record.videos.slice(-past.videos):[],exams:record.exams?.slice(0,past.exams),
        homeworkTitle:past.homeworkTitle}:record;
      const id=lesson.id+'-'+date;
      const videos=(entry.videos||[]).filter(v=>/^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)[a-z0-9_-]{11}$/i.test(v.url));
      const exams=(entry.exams||[]).map(e=>{
        const score=e.scores?.[sid]??null;
        return {title:e.title,max:e.max,score,attempt_status:score===null?'결과 대기':score+' / '+e.max+'점',result_available:score!==null};
      });
      const status=entry.homework?.[sid]??'배정됨';
      const homework=entry.homeworkTitle?[{title:entry.homeworkTitle,display:status,student_instructions:entry.homeworkTitle,submission_guide:'담당 선생님에게 제출 · '+status}]:[];
      payload.sessions.push({id,date,campus:true,lecture_id:course.id,lecture:group.name+' · '+course.name,order:index+1,
        title:lesson.title+(date===lesson.date?'':' (보강)'),time:entry.time??lesson.time,attendance:entry.attendance?.[sid]??null,
        materials:[],video_items:videos,videos:videos.map(v=>v.title),exams,homework});
      for(const n of entry.notices||[])payload.notices.unshift({date,title:n.title,detail:n.body});
    }
  }
  return payload;
}

const json=(obj,status=200,extra={})=>new Response(JSON.stringify(obj),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...extra}});
const fingerprint=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),n=>n.toString(16).padStart(2,'0')).join('');
const sessionName='__Host-dawon-review';
function key(request){
  return request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-dawon-review=([a-f0-9-]{36})(?:;|$)/)?.[1];
}
async function load(db,key){
  if(!key)return null;
  const row=await db.prepare('SELECT value, revision FROM reviews WHERE id=?').bind(key).first();
  return row?{model:JSON.parse(row.value),rev:row.revision}:{model:{...sample(),secret:await fingerprint('review|'+key)},rev:0};
}
export async function learning(request,env,original) {
  const response=await original();
  if(!response.ok||!key(request))return response;
  try{
    const row=await load(env.CAMPUS,key(request));
    if(!row)return response;
    return json(project(row.model,await response.json()));
  }catch{return json({error:'수업 기록 조회에 실패했습니다.'},503)}
}
export async function campusApi(request,env) {
  if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin||
    request.headers.get('Content-Type')!=='application/json')return json({error:'허용되지 않은 요청입니다.'},403);
  let body;
  try{
    if(Number(request.headers.get('Content-Length'))>96000)throw Error();
    body=await request.json();
    if(!body||JSON.stringify(body).length>96000)throw Error();
  }catch{return json({error:'입력 내용을 확인해 주세요.'},400)}
  try{
    const db=env.CAMPUS;
    let session=key(request), row=await load(db,session);
    const {type,id,token,rev,scope,data}=body;
    if(type==='directory'){
      if(!row){
        session=crypto.randomUUID();
        row=await load(db,session);
      }
      return json({actors:actors(row.model)},200,{'Set-Cookie':sessionName+'='+session+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000'});
    }
    const denied=()=>json({error:'데모 계정을 다시 선택해 주세요.'},403);
    if(!row||typeof id!=='string'||!actors(row.model).some(a=>a.id===id))return denied();
    const signed=await fingerprint(row.model.secret+'|'+id);
    if(type==='login')return json({token:signed});
    if(token!==signed)return denied();
    if(type==='read'){
      try{return json({rev:row.rev,...view(row.model,id,scope)})}catch{return json({error:'이 학원에 접근할 수 없습니다. 소속 지점을 확인해 주세요.'},403)}
    }
    if(type!=='write')return json({error:'요청을 확인해 주세요.'},400);
    const stale=()=>json({error:'다른 화면에서 먼저 변경했습니다. 새로 불러온 뒤 다시 확인해 주세요.'},409);
    if(rev!==row.rev)return stale();
    let result;
    try{
      result=change(row.model,id,data);
    }catch(err){return json({error:err instanceof TypeError?'입력 항목을 확인해 주세요.':err.message},422)}
    const value=JSON.stringify(row.model);
    if(new TextEncoder().encode(value).length>1800000)return json({error:'데모 저장 용량에 도달했습니다. 새 브라우저 프로필에서 다시 체험할 수 있습니다.'},413);
    const saved=rev===0
      ?await db.prepare('INSERT OR IGNORE INTO reviews(id,value,revision) VALUES(?,?,1)').bind(session,value).run()
      :await db.prepare('UPDATE reviews SET value=?,revision=revision+1 WHERE id=? AND revision=?').bind(value,session,rev).run();
    if(saved.meta.changes!==1)return stale();
    return json({...result,rev:rev+1,date:today()});
  }catch{return json({error:'데모 저장소에 연결할 수 없습니다. 잠시 뒤 다시 시도해 주세요.'},503)}
}
