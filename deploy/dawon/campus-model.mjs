import {applyLesson} from './campus-lesson.mjs';

export const today = () => new Date(Date.now()+32400000).toISOString().slice(0,10);
const uid = () => crypto.randomUUID().replaceAll('-','');
const dayOffset = (day,n) => new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
function check(ok, why = '이 작업을 할 권한이 없습니다.') {
  if (!ok) throw new Error(why);
}
function label(input, limit=40) {
  const value = typeof input === 'string' ? input.trim() : '';
  check(value && value.length <= limit && !/[\x00-\x1f]/.test(value),'입력 내용을 확인해 주세요.');
  return value;
}
const find = (rows,id) => rows.find(row=>row.id===id);
function get(rows,id) {
  const row = find(rows,id);
  check(row,'대상을 찾을 수 없습니다. 목록을 새로 열어 주세요.');
  return row;
}
function add(rows,name,props={}) {
  check(!rows.some(r=>r.name===name),'같은 이름이 있습니다. 구분할 수 있는 이름을 입력해 주세요.');
  const row={id:uid(),name,...props};
  rows.push(row);
  return row;
}
export function newRoom(branch,teacher,id=uid()) {
  return {id,branch,teacher,active:true,students:[],classes:[],assistants:[]};
}
export function sample(date=today()) {
  const branches=[['dc','대치관','강남구 도곡로 501, SM타워 2층'],['md','목동관','양천구 목동동로 411, 2층'],['sp','송파관','송파구 위례성대로18길 28-20']].map(([id,name,address])=>({id,name,address}));
  const teachers=['김선생 1','이선생 2','박선생 3','정선생 4','최선생 5','한선생 6','오선생 7','신선생 8','조선생 9','서선생 10'].map((name,i)=>({id:'t'+i,name}));
  const model={branches,teachers,rooms:[],history:[]};
  const first=date.slice(0,7)+'-01';
  for(const [i,b] of ['dc','dc','dc','dc','md','md','md','md','sp','sp','sp'].entries()){
    const room=newRoom(b,i===4?'t0':'t'+(i>4?i-1:i),'r'+i);
    model.rooms.push(room);
    room.assistants=[{id:'a'+i,name:'수업조교 '+(i+1),active:true}];
    const total=[53,46,37,49,44,32,40,43,46,35,39][i];
    const offset=n=>dayOffset(first,Math.min(n,Number(date.slice(8))-1));
    for(let n=0;n<total+6;n++){
      const start=n<total-3-i%5?dayOffset(first,-125+((n*23+i*7)%125)):n<total?offset((i*3+n*5)%19):dayOffset(first,-110);
      const end=n>=total?(n<total+1+i%3?offset((i*2+n)%16):dayOffset(first,-3-i)):null;
      room.students.push({id:'s'+i+'n'+n,name:i===0&&n===0?'김학생 2':['강','박','이','최','오','정','한','배'][n%8]+'학생 '+(i*80+n+3),
        school:['예시고','샘플고','가상고'][n%3],grade:'고'+(1+n%2),periods:[{start,end}]});
    }
    let at=0;
    for(let k=0;k<3;k++){
      const num=Math.ceil((total-at)/(3-k));
      const group={id:room.id+'c'+k,name:['하이퍼 1반','SKY '+(i+1)+'반','예시고 내신반'][k],
        track:['HYPER','SKY','내신'][k],capacity:[20,22,24][k],ids:room.students.slice(at,at+num).map(s=>s.id),courses:[]};
      at+=num;
      const course={id:group.id+'p',name:['공통수학 1 심화','대수 개념과 실력','학교별 내신 대비'][k],lessons:[]};
      for(let j=0;j<3;j++){
        const day=dayOffset(date,7*(j-1)+k);
        const status={};
        if(j===0 || (j===1 && i%2 && k===0)) group.ids.forEach((id,n)=>{status[id]=n===4?'지각':'출석'});
        const work={attendance:status};
        if(!j) Object.assign(work,{exams:[{title:'단원 확인',max:100,scores:Object.fromEntries(group.ids.map((id,n)=>[id,65+n*7%36]))}],homeworkTitle:'유형 연습 1~12번',homework:Object.fromEntries(group.ids.map((id,n)=>[id,n===1?'미제출':'제출']))});
        course.lessons.push({id:course.id+'l'+j,date:day,time:['17:00','19:00','20:30'][k],
          title:[['다항식의 연산','항등식과 나머지정리','인수분해'],['지수의 확장','로그의 성질','지수함수'],['기본 유형','서술형 연습','모의고사']][k][j],days:{[day]:work}});
      }
      group.courses.push(course);
      room.classes.push(group);
    }
  }
  return model;
}

export function actors(m){
  const list=[{id:'hq',name:'본사 수퍼바이저',role:'admin'}];
  for(const b of m.branches) for(const [key,title] of [['head','지점장'],['desk','실장']])
    list.push({id:key+b.id,branch:b.id,name:b.name+' '+title,role:'admin'});
  for(const t of m.teachers) if(m.rooms.some(r=>r.active&&r.teacher===t.id)) list.push({...t,role:'teacher'});
  for(const r of m.rooms) if(r.active) for(const a of r.assistants) if(a.active)
    list.push({id:a.id,name:a.name+' · '+get(m.branches,r.branch).name+' '+get(m.teachers,r.teacher).name,role:'assistant',room:r.id});
  return list;
}
export function visible(m,user) {
  return m.rooms.filter(r=>user.role==='admin'?(!user.branch||r.branch===user.branch):
    r.active && (user.role==='teacher'?user.id===r.teacher:user.room===r.id));
}
function active(s,day){
  return s.periods.some(p=>p.start<=day&&(!p.end||p.end>day));
}
function metrics(rooms,month,cutoff) {
  const students=rooms.flatMap(r=>r.students);
  const start=month+'-01', before=dayOffset(start,-1);
  const next=new Date(Date.UTC(+month.slice(0,4),+month.slice(5),1)).toISOString().slice(0,10);
  const end=next>cutoff?cutoff:dayOffset(next,-1);
  const periods=students.flatMap(s=>s.periods);
  const inMonth=day=>day>=start&&day<=end;
  const count=day=>students.filter(s=>active(s,day)).length;
  const entered=periods.filter(p=>inMonth(p.start)).length;
  const left=periods.filter(p=>inMonth(p.end)).length;
  const groups=rooms.flatMap(r=>r.classes);
  return {count:count(end),entered,left,delta:entered-left,
    trend:[count(before),...Array.from({length:Number(end.slice(-2))},(_,j)=>count(dayOffset(start,j)))],
    seats:groups.reduce((n,g)=>n+g.capacity,0),filled:groups.reduce((n,g)=>n+g.ids.length,0),
    classes:groups.length,teachers:new Set(rooms.map(r=>r.teacher)).size};
}
export function view(m,id,scope={},date=today()){
  const user=get(actors(m),id), rooms=visible(m,user);
  const allowed=rooms.map(r=>r.id);
  const branches=m.branches.filter(b=>user.role==='admin'?!user.branch||b.id===user.branch:rooms.some(r=>r.branch===b.id));
  const teachers=m.teachers.filter(t=>id==='hq'||rooms.some(r=>r.teacher===t.id));
  const month=scope.month||date.slice(0,7);
  check(/^20\d\d-(0[1-9]|1[012])$/.test(month)&&month<=date.slice(0,7),'집계 월을 확인해 주세요.');
  const room=scope.room?get(rooms,scope.room):null;
  const data={user,date,month,branches,teachers,rooms:rooms.map(({id,teacher,branch,active})=>({id,teacher,branch,active})),room};
  if(user.role==='admin'){
    data.total=metrics(rooms,month,date);
    data.byBranch=branches.map(b=>({id:b.id,...metrics(rooms.filter(r=>r.branch===b.id),month,date)}));
    data.byRoom=rooms.map(r=>({id:r.id,...metrics([r],month,date),groups:r.classes.map(g=>({name:g.name,filled:g.ids.length,seats:g.capacity,id:g.id}))}));
    data.history=m.history.filter(row=>row.room?allowed.includes(row.room):branches.some(b=>b.id===row.branch));
  }
  if(user.role==='assistant'&&room) data.room={...room,assistants:[]};
  return data;
}

// Freeze only content already available to a departing learner. New posts remain private.
function setMembers(group,next,date){
  for(const c of group.courses)for(const lesson of c.lessons)for(const [day,record] of Object.entries(lesson.days)){
    for(const sid of group.ids){
      if(next.includes(sid)||day>date||(record.studentIds&&!record.studentIds.includes(sid)))continue;
      record.departed??={};
      record.departed[sid]={exams:record.exams?.length??0,notices:record.notices?.length??0,
        videos:record.videos?.length??0,homeworkTitle:record.homeworkTitle};
    }
  }
  group.ids=[...next];
}
export function change(m,id,input,date=today()) {
  const user=get(actors(m),id), admin=user.role==='admin';
  const {action}=input;
  let note,branch,room,focus;
  if(action==='branch'){
    check(id==='hq');
    branch=add(m.branches,label(input.name),{address:label(input.address,90)}).id;
    note='지점 등록 · '+label(input.name);
  }else if(action==='assign'){
    check(admin&&(!user.branch||input.branch===user.branch));
    branch=get(m.branches,input.branch).id;
    const t=input.teacher?get(m.teachers,input.teacher):add(m.teachers,label(input.name));
    check(!user.branch||!input.teacher||visible(m,user).some(r=>r.teacher===t.id));
    check(!m.rooms.some(r=>r.branch===branch&&r.teacher===t.id),'이미 배정된 선생님입니다. 이용 상태를 확인해 주세요.');
    room=newRoom(branch,t.id);
    m.rooms.push(room);
    note='선생님 배정 · '+t.name;
  }else{
    room=get(visible(m,user),input.room);
    branch=room.branch;
    const r=room;
    const canManage=user.role!=='assistant';
    const group=()=>get(r.classes,input.group);
    const course=()=>get(group().courses,input.course);
    const capacity=()=>{const n=Number(input.capacity);check(Number.isSafeInteger(n)&&n>=1&&n<=300,'정원은 1~300명입니다.');return n};
    switch(action){
      case 'access':
        check(admin&&typeof input.active==='boolean'&&r.active!==input.active);
        r.active=input.active;
        note=r.active?'학원 이용 재개':'학원 이용 중지';
        break;
      case 'assistant':
        check(canManage);
        add(r.assistants,label(input.name),{active:true});
        note='조교 등록 · '+label(input.name);
        break;
      case 'assistantAccess': {
        check(canManage);
        const a=get(r.assistants,input.assistant);
        a.active=!a.active;
        note=a.name+(a.active?' · 조교 이용 재개':' · 조교 이용 중지');
        break;
      }
      case 'student':{
        const name=label(input.name),school=label(input.school),grade=label(input.grade,10);
        check(!r.students.some(s=>s.name===name&&s.school===school&&s.grade===grade),'이미 등록된 학생입니다. 동명이인은 이름에 구분을 붙여 주세요.');
        const s={id:uid(),name,school,grade,periods:[{start:date,end:null}]};
        if(input.group){
          const g=group();
          check(g.ids.length<g.capacity,'정원이 찼습니다. 다른 반을 선택해 주세요.');
          g.ids.push(s.id);
        }
        r.students.push(s);
        note='학생 등록 · '+name+(input.group?' / '+group().name:'');
        break;
      }
      case 'enroll':{
        const s=get(r.students,input.student);
        check(active(s,date)!==input.active&&typeof input.active==='boolean','이미 처리한 학생입니다.');
        if(input.active) s.periods.push({start:date,end:null});
        else {
          s.periods.at(-1).end=date;
          for(const g of r.classes)setMembers(g,g.ids.filter(key=>key!==s.id),date);
        }
        note=(input.active?'재등록':'퇴원')+' · '+s.name;
        break;
      }
      case 'group':{
        check(['1%','HYPER','SKY','내신'].includes(input.track),'반 과정을 선택해 주세요.');
        const g=add(r.classes,label(input.name),{track:input.track,capacity:capacity(),ids:[],courses:[]});
        focus={group:g.id};
        note='반 개설 · '+g.name;
        break;
      }
      case 'members':{
        const g=group(), max=capacity();
        check(Array.isArray(input.ids)&&new Set(input.ids).size===input.ids.length&&input.ids.every(v=>active(get(r.students,v),date)),'현재 재원 중인 학생만 배정해 주세요.');
        check(input.ids.length<=max,'정원을 초과했습니다. 선택 인원이나 정원을 조정해 주세요.');
        note=g.name+' · 반 편성 '+g.ids.length+'명 → '+input.ids.length+'명, 정원 '+g.capacity+' → '+max;
        g.capacity=max; setMembers(g,input.ids,date);
        break;
      }
      case 'course':{
        const g=group();
        const c=add(g.courses,label(input.name,60),{lessons:[]});
        focus={group:g.id,course:c.id};
        note=g.name+' · 강의 개설 · '+c.name;
        break;
      }
      case 'session':{
        const c=course(), {time,date:day}=input;
        check(/^20\d\d-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&dayOffset(day,0)===day&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time),'수업 날짜와 시간을 확인해 주세요.');
        check(!c.lessons.some(l=>l.date===day&&l.time===time),'이 강의에 같은 시각의 차시가 있습니다.');
        const l={id:uid(),title:label(input.title,60),date:day,time,days:{[day]:{attendance:{}}}};
        c.lessons.push(l);
        focus={group:group().id,course:c.id,lesson:l.id};
        note=c.name+' · 차시 추가 · '+l.title;
        break;
      }
      case 'lesson':{
        const g=group(), c=course(), lesson=get(c.lessons,input.lessonId);
        const students=g.ids.map(s=>get(r.students,s));
        note=g.name+' / '+c.name+' / '+lesson.title+' · '+applyLesson(lesson,students,input);
        break;
      }
      default: throw new Error('지원하지 않는 요청입니다.');
    }
  }
  const audit={time:Date.now(),actor:id,who:user.name,branch,room:room?.id,note};
  m.history.unshift(audit);
  return {note,focus};
}
