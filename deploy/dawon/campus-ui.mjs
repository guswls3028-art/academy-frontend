export function mount(renderLesson){
  const $=id=>document.getElementById(id);
  const root=$('root'),picker=$('account'), error=$('error'), toast=$('toast'), dialog=$('popup');
  const admin=location.pathname==='/supervisor', app=admin?'admin':'teacher';
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const E=escape;
  const store='campus-'+app;
  let account=JSON.parse(sessionStorage.getItem(store)||'null'),state,parts=[],dirty=false,busy=false,serial=0,timer;
  const [link,button]=[
    (to,label,cls='text')=>`<a class="${cls}" href="#${E(to)}">${label}</a>`,
    (fn,label,cls='',id='')=>`<button type="button" class="${cls}" data-do="${fn}" data-key="${E(id)}">${label}</button>`];
  const input=(label,name,type='text',value='',extra='')=>`<label>${label}<input name="${name}" type="${type}" value="${E(value)}" ${extra} required maxlength="40"></label>`;
  const select=(title,key,html,extra='')=>`<label>${title}<select name="${key}" ${extra}>${html}</select></label>`;
  const options=(list,current)=>list.map(t=>`<option value="${t.id}" ${current===t.id?'selected':''}>${E(t.name)}</option>`).join('');
  const empty=msg=>`<div class="empty">${msg}</div>`;
  const title=(heading,action='')=>`<div class="heading"><h1>${heading}</h1>${action}</div>`;
  const tabs=(links,chosen)=>`<div class="tabs">${links.map(([href,name])=>link(href,name,href===chosen?'chosen':'')).join('')}</div>`;
  const one=(rows,id)=>rows.find(x=>x.id===id);
  const branch=id=>E(one(state.branches,id)?.name),teacher=id=>E(one(state.teachers,id)?.name);
  const roomName=r=>branch(r.branch)+' · '+teacher(r.teacher);
  const dateLabel=date=>date.replaceAll('-','.');
  const num=n=>n.toLocaleString('ko-KR');
  const delta=n=>`<strong class="${n>0?'rise':n<0?'fall':'muted'}">${n>0?'+':''}${n}명</strong>`;
  const ratio=r=>r.seats?`<span class="ratio"><progress max="${r.seats}" value="${r.filled}"></progress><b>${Math.round(r.filled/r.seats*100)}%</b><small>${r.filled}/${r.seats}명</small></span>`:'<span class="muted">등록된 반 없음</span>';
  function table(labels,rows,cls=''){
    return rows.length?`<table class="grid ${cls}"><thead><tr>${labels.map(l=>`<th scope="col">${l}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map((cell,i)=>`<td data-label="${labels[i]}">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`:empty('표시할 내역이 없습니다.');
  }
  function fail(err){
    const box=dialog.open?$('formError'):error;
    box.innerHTML=E(err.message||'연결이 끊겼습니다. 잠시 뒤 다시 시도해 주세요.')+' '+(err.code===409?button('reload','다시 불러오기'):err.code===403?button('switch','계정 선택'):'');
    box.hidden=false;
    box.focus();
  }
  function notice(msg){
    toast.textContent=msg;
    toast.hidden=false;
    clearTimeout(timer);
    timer=setTimeout(()=>toast.hidden=true,3400);
  }
  async function api(type,body={}){
    const res=await fetch('/campus/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...account,type,...body})});
    if(!res.headers.get('Content-Type')?.includes('json'))throw Error('네트워크를 확인한 후 다시 시도해 주세요.');
    const payload=await res.json();
    if(!res.ok)throw Object.assign(new Error(payload.error),{code:res.status});
    return payload;
  }
  function confirmLeave(){
    if(busy)return false;
    if(dirty&&!window.confirm('저장하지 않은 입력이 있습니다. 이 화면을 나갈까요?'))return false;
    dirty=false; return true;
  }
  async function choose(){
    account=null;state=null;sessionStorage.removeItem(store);
    history.replaceState(null,'',location.pathname);
    root.innerHTML=empty('체험 계정을 불러오는 중입니다.');
    error.hidden=true;
    try{
      const {actors}=await api('directory');
      const group=(role,title)=>`<optgroup label="${title}">${options(actors.filter(a=>a.role===role))}</optgroup>`;
      picker.innerHTML=`<div class="entry"><div class="brand"><img src="/dawon-brand.svg" alt="">다원수학</div>
        <h1>${admin?'수퍼바이저':'선생님'} 앱</h1>
        <p>${admin?'지점별 재원 추이를 확인하고 선생님 학원을 관리합니다.':'담당 반에서 강의와 차시를 열고 수업을 기록합니다.'}</p>
        <form id="login">${select('체험 계정','actor',admin?group('admin','본사와 지점 관리자'):group('teacher','선생님')+group('assistant','조교'))}
        <button class="primary">체험 시작</button></form>
        <p class="help">이 브라우저에서 역할별로 같은 예시 데이터를 사용합니다. 실제 개인정보는 입력하지 마세요.</p></div>`;
      root.innerHTML='';picker.hidden=false;
    }catch(err){root.innerHTML=empty(button('switch','다시 시도'));fail(err)}
  }
  async function login(id){
    const {token}=await api('login',{id});
    account={id,token};
    sessionStorage.setItem(store,JSON.stringify(account));
    picker.hidden=true;
    await load();
  }
  const monthKey=()=>sessionStorage.getItem('campus-month')||'';
  const home=()=>admin?'overview':'school';
  function go(path,replace=false){
    if(!confirmLeave())return;
    dialog.close();picker.hidden=true;
    history[replace?'replaceState':'pushState'](null,'','#'+path);
    return load();
  }
  async function load(){
    const run=++serial;
    if(!account)return choose();
    error.hidden=true;
    const path=(location.hash.slice(1)||home()).split('/');
    const room=path[0]==='school'?path[1]:null;
    root.setAttribute('aria-busy','true');
    if(state&&room!==state.room?.id)root.innerHTML=empty('학원을 불러오는 중입니다.');
    try{
      const next=await api('read',{scope:{room,month:admin&&path[0]==='overview'?monthKey():''}});
      if(serial!==run)return;
      if(admin!==(next.user.role==='admin'))return choose();
      state=next;
      parts=path;
      if(!admin&&!room) {
        if(!state.rooms.length)return choose();
        return go('school/'+state.rooms[0].id,true);
      }
      render();
      window.scrollTo(0,0);
    }catch(err){
      if(serial!==run)return;
      root.innerHTML=empty(button('reload','다시 시도')+' '+button('switch','계정 선택'));
      fail(err);
    }finally{if(run===serial)root.removeAttribute('aria-busy')}
  }
  async function save(data){
    if(busy)return false;
    busy=true;error.hidden=true;
    root.inert=true;
    if(dialog.open){$('formError').hidden=true;$('confirm').disabled=true}
    let result;
    try{
      result=await api('write',{rev:state.rev,data:{room:state.room?.id,group:parts[3],course:parts[4],...data}});
    }catch(err){
      fail(err);return false;
    }finally{
      root.inert=false;busy=false;
      if(dialog.open)$('confirm').disabled=false;
    }
    dirty=false;dialog.close();
    notice('저장했습니다 · '+result.note);
    const f=result.focus;
    if(f)await go(['school',state.room.id,'classes',f.group,f.course,f.lesson].filter(Boolean).join('/'));
    else await load();
    return true;
  }
  function graph(m){
    const t=m.trend, lo=Math.min(...t)-1,hi=Math.max(...t)+1;
    const pts=t.map((v,i)=>[12+i*480/(t.length-1),89-80*(v-lo)/(hi-lo)]);

    return `<figure><figcaption>일별 재원생 <span>${num(t[0])}명에서 ${num(t.at(-1))}명으로</span></figcaption>
      <svg viewBox="0 0 504 103" role="img" aria-label="전월 말부터 ${t.length-1}일까지의 재원생 추이">
      <defs><linearGradient id="wash" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#1e72c9" stop-opacity=".18"/><stop offset="1" stop-color="#1e72c9" stop-opacity=".015"/></linearGradient></defs>
      ${[10,50,90].map(y=>`<path d="M10 ${y}H494" stroke="#dde6ef" stroke-dasharray="3 4"/>`).join('')}
      <path d="M${pts.join(' L')} L492 98 H12Z" fill="url(#wash)"/><polyline points="${pts.join(' ')}" stroke="#1765b9" stroke-width="3" stroke-linejoin="round" fill="none"/>
      ${pts.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" fill="#1765b9" r="${i===t.length-1?5:2}"><title>${i?i+'일':'전월 말'} ${t[i]}명</title></circle>`).join('')}</svg>
      <div class="axis"><span>전월 말</span><span>${t.length-1}일</span></div></figure>`;
  }
  function stats(m) {
    return `<section class="trend panel"><div><div class="muted">재원생</div><div class="total">${num(m.count)}<small>명</small> ${delta(m.delta)}</div>
      <div class="numbers"><span>전월 말<b>${m.trend[0]}명</b></span><span>신규·재등록<b>${m.entered}명</b></span><span>퇴원<b>${m.left}명</b></span></div></div>${graph(m)}</section>`;
  }
  function overview(){
    const b=parts[1]||state.user.branch;
    const selected=b&&one(state.byBranch,b);
    const focus=selected||state.total, name=selected?branch(b):'전 지점';
    const months=Array.from({length:12},(_,i)=>{
      const d=new Date(state.date.slice(0,7)+'-01');
      d.setUTCMonth(d.getUTCMonth()-i);
      return {id:d.toISOString().slice(0,7),name:d.getUTCFullYear()+'년 '+(d.getUTCMonth()+1)+'월'};
    });
    const bar='<select id="month" aria-label="재원생 집계 월">'+options(months,state.month)+'</select>';
    const rows=state.byBranch.map(m=>[link('overview/'+m.id,branch(m.id)+' ›'),m.teachers+'명',m.count+'명',delta(m.delta),m.entered+'명',m.left+'명',ratio(m)]);
    return `${selected&&!state.user.branch?link('overview','‹ 전 지점 현황','back'):''}
      ${title(name+' 운영 현황',bar)}${stats(focus)}
      <div class="heading"><h2>${selected?'선생님별 현황':'지점별 현황'}</h2>${selected?button('assign','＋ 선생님 배정','primary',b):link('branches','지점 관리 ›')}</div>
      ${selected?roomTable(b):table(['지점','선생님','재원생','증감','신규·재등록','퇴원','현재 충원율'],rows)}
      <p class="help">재원생은 선생님과 지점별 명단을 기준으로 합산합니다. 한 학원에서 여러 반을 듣는 학생은 한 명으로 셉니다. 증감은 전월 말 대비이며 충원율은 현재 배정 인원 ÷ 정원입니다.</p>
      ${selected?'<div class="heading"><h2>반별 충원율</h2></div>'+occupancy(b):`<div class="heading"><h2>반별 충원율</h2>${link('fill','전체 반 보기 ›')}</div>`+occupancy('',5)}`;
  }
  function occupancy(b,limit=Infinity) {
    const groups=state.byRoom.flatMap(m=>{
      const r=one(state.rooms,m.id);
      if(b&&b!==r.branch)return [];
      return m.groups.map(g=>({...g,r}));
    }).sort((a,b)=>a.filled/a.seats-b.filled/b.seats);
    return table(['반 이름','지점','선생님','현재 충원율','잔여석'],groups.slice(0,limit).map(g=>[link('school/'+g.r.id+'/classes/'+g.id,E(g.name)+' ›'),branch(g.r.branch),teacher(g.r.teacher),ratio(g),g.seats-g.filled+'석']));
  }
  const filterBar=(key,caption)=>`<div class="row filters">${state.branches.length>1?`<select aria-label="지점 선택" id="branch" data-base="${key}"><option value="">전체 지점</option>${options(state.branches,parts[1])}</select>`:''}<input id="search" type="search" aria-label="${caption}" placeholder="${caption}"></div>`;
  function roomTable(b,manage=false) {
    const rows=state.rooms.filter(r=>!b||r.branch===b).map(r=>{
      const m=one(state.byRoom,r.id);
      const who=`<b>${teacher(r.teacher)}</b>`+(r.active?'':' <small class="fall">이용 중지</small>');
      return [who,branch(r.branch),m.count+'명',delta(m.delta),...(manage?[m.classes+'개']:[m.entered+'명',m.left+'명']),ratio(m),link('school/'+r.id,'학원 열기','btn')+(manage?' '+button('access',r.active?'이용 중지':'이용 재개','quiet',r.id):'')];
    });
    return table(['선생님','지점','재원생','증감',...(manage?['반']:['신규·재등록','퇴원']),'현재 충원율','상세'],rows);
  }
  function supervisor(){
    switch(parts[0]){
      case 'branches':return title('지점 관리',state.user.branch?'':button('branch','＋ 지점 등록','primary'))+table(['지점','주소','선생님','재원생','배정'],state.branches.map(b=>{
        const m=one(state.byBranch,b.id);
        return [link('overview/'+b.id,E(b.name)+' ›'),E(b.address),m.teachers+'명',m.count+'명',button('assign','선생님 배정','',b.id)];
      }));
      case 'teachers':return title('선생님 관리',button('assign','＋ 선생님 배정','primary',parts[1]))+filterBar('teachers','선생님 이름 검색')+roomTable(parts[1],true);
      case 'fill':return title('반별 충원율')+filterBar('fill','반 또는 선생님 검색')+occupancy(parts[1]);
      case 'audit':return title('작업 이력')+filterBar('audit','작업자 또는 내용 검색')+table(['일시','작업자','대상 학원','작업 내용'],state.history.filter(a=>!parts[1]||a.branch===parts[1]).map(a=>[new Date(a.time+32400000).toISOString().slice(0,19).replace('T',' '),E(a.who),a.room?roomName(one(state.rooms,a.room)):branch(a.branch),E(a.note)]),'logs');
      default:return overview();
    }
  }


  function school(r){
    const base='school/'+r.id+'/', page=parts[2]||'classes';
    const g=one(r.classes,parts[3]),c=g&&one(g.courses,parts[4]),l=c&&one(c.lessons,parts[5]);
    const active=r.students.filter(s=>!s.periods.at(-1).end);
    const top=admin?`<div class="acting">${link('overview/'+r.branch,'‹ 지점으로')}<span><b>${roomName(r)}</b>에서 ${E(state.user.name)} 권한으로 작업 중입니다. 수정 이력이 남습니다.</span></div>`:'';
    const connected=r.id==='r0'?`<p class="example">학생·학부모 체험과 연결된 학생은 <b>김학생 2</b>입니다. ${link('/?date='+state.date,'학생 화면 보기 ›').replace('href="#/','href="/')}</p>`:'';
    if(page==='assistants'&&state.user.role!=='assistant') {
      return top+title('조교 관리',button('assistant','＋ 조교 등록','primary'))+`<p>${roomName(r)}의 모든 반에서 함께 수업을 운영합니다. 다른 지점의 조교 명단은 분리됩니다.</p>`+
        table(['조교','담당 범위','상태','계정 관리'],r.assistants.map(a=>[E(a.name),'전체 '+r.classes.length+'개 반',a.active?'활동 중':'이용 중지',button('assistantAccess',a.active?'이용 중지':'이용 재개','',a.id)]))+'<p class="help">등록한 조교는 계정 전환에서 선택할 수 있습니다.</p>';
    }
    if(page==='students'){
      const archived=parts[3]==='left';
      return top+title('학생 명단',button('student','＋ 학생 등록','primary'))+connected+
        tabs([[base+'students','재원 '+active.length+'명'],[base+'students/left','퇴원 '+(r.students.length-active.length)+'명']],base+'students'+(archived?'/left':''))+
        filterBar('', '학생 이름·학교·반 검색').replace(/<select.*?<\/select>/,'')+
        table(['이름','학교','학년',archived?'퇴원일':'등록일','소속 반','학적'],r.students.filter(s=>!!s.periods.at(-1).end===archived).reverse().map(s=>[
          E(s.name),E(s.school),E(s.grade),dateLabel(archived?s.periods.at(-1).end:s.periods.at(-1).start),
          r.classes.filter(g=>g.ids.includes(s.id)).map(g=>link(base+'classes/'+g.id,E(g.name))).join(', ')||(archived?'—':'미배정'),
          button('enroll',archived?'재등록':'퇴원 처리','quiet',s.id)]));
    }
    const classPath=base+'classes';
    if(g){
      const back=(path,label)=>link(path,'‹ '+E(label),'back');
      const groupPath=classPath+'/'+g.id;
      if(c){
        const coursePath=groupPath+'/'+c.id;
        if(l)return top+back(coursePath,g.name+' / '+c.name)+'<div id="lesson"></div>';
        return top+back(groupPath,g.name)+title(E(c.name),button('session','＋ 차시 추가','primary'))+
          `<p class="muted">${E(g.name)} · 수강생 ${g.ids.length}명</p>`+
          (c.lessons.length?table(['차시','수업일','시작 시간','출결 입력','수업 운영'],c.lessons.map((l,i)=>[
            link(coursePath+'/'+l.id,(i+1)+'차시　'+E(l.title)),dateLabel(l.date),l.time,
            g.ids.filter(id=>l.days[l.date].attendance?.[id]).length+' / '+g.ids.length+'명',link(coursePath+'/'+l.id,'수업 열기','btn')
          ])):empty('아직 차시가 없습니다. 차시 추가로 첫 수업을 등록하세요.'));
      }
      const roster=parts[4]==='roster';
      return top+back(classPath,'내 반')+title(E(g.name),`<div class="row">${button('members','반 편성')}${button('course','＋ 강의 개설','primary')}</div>`)+
        `<p class="muted">${E(g.track)} · ${g.ids.length} / ${g.capacity}명 · ${teacher(r.teacher)}</p>`+
        tabs([[groupPath,'강의 목록'],[groupPath+'/roster','반 명단 '+g.ids.length+'명']],groupPath+(roster?'/roster':''))+
        (roster?table(['이름','학교','학년','등록일'],active.filter(s=>g.ids.includes(s.id)).map(s=>[E(s.name),E(s.school),E(s.grade),s.periods.at(-1).start])):
        g.courses.length?table(['강의 이름','수강생','차시','강의 운영'],g.courses.map(c=>[link(groupPath+'/'+c.id,E(c.name)),g.ids.length+'명',c.lessons.length+'회',link(groupPath+'/'+c.id,'강의 열기','btn')])):empty('반 편성으로 학생을 배정하고 강의를 개설하세요.'))+
        '<p class="help">이 반의 학생이 강의 수강생으로 연결됩니다. 수업일과 보강일은 차시에서 관리합니다.</p>';
    }
    const schedule=[];
    for(const g of r.classes)for(const c of g.courses)for(const l of c.lessons){
      const day=l.days[state.date];
      if(day){
        const ids=day.studentIds?day.studentIds.filter(id=>g.ids.includes(id)):g.ids;
        if(day.studentIds&&!ids.length)continue;
        const pending=ids.filter(id=>!day.attendance?.[id]).length;
        schedule.push([day.time||l.time,E(g.name),E(c.name)+' · '+E(l.title)+(day.studentIds?' (보강)':''),pending?`<b class="fall">미입력 ${pending}명</b>`:'입력 완료',link([classPath,g.id,c.id,l.id,'today'].join('/'),'출결 열기','btn')]);
      }
    }
    return top+title('내 반',button('group','＋ 반 만들기','primary'))+
      `<h2>오늘 수업 <small>${dateLabel(state.date)}</small></h2>`+
      (schedule.length?table(['시작','반','강의 · 차시','출결','수업 운영'],schedule.sort()):empty('오늘 예정된 수업이 없습니다.'))+
      `<div class="heading"><h2>담당 반 <small>${r.classes.length}개</small></h2><input id="classSearch" type="search" placeholder="반 또는 과정 검색" aria-label="반 또는 과정 검색"></div>`+
      (r.classes.length?`<div id="classes">${table(['반 이름','과정','배정 인원','강의','반 운영'],r.classes.map(g=>[link(classPath+'/'+g.id,E(g.name)+' ›'),E(g.track),ratio({filled:g.ids.length,seats:g.capacity}),g.courses.length+'개',link(classPath+'/'+g.id,'반 열기','btn')]))}</div>`:empty('반 만들기에서 과정과 정원을 입력하세요.'))+connected;
  }
  function render(){
    const r=state.room;
    const scope=r?'school/'+r.id+'/':'';
    const icons={
      overview:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
      branches:'M3 21h18M5 21V4h10v17M15 10h4v11M9 8h2M9 12h2M9 16h2',
      teachers:'M15 21v-2a6 6 0 0 0-12 0v2M9 11a4 4 0 1 0 0-8 4 4 0 1 0 0 8M16 4q6 3 0 6M17 14q5 1 4 7',
      fill:'M4 20V10h3v10zM11 20V4h3v16zM18 20v-7h3v7z',
      audit:'M3 12a9 9 0 1 0 3-7L3 8M3 3v5h5M12 7v5l4 2',
      classes:'M3 4h18v15H3zM7 9h10M7 14h5M9 19v2M15 19v2',
      students:'M5 3h15v18H5zM3 7h3M3 12h3M3 17h3M13 11a2 2 0 1 0 0-4 2 2 0 1 0 0 4M9 17a4 4 0 0 1 8 0',
    };
    const items=r?[['classes','내 반','▤'],['students','학생 명단','♙'],...(state.user.role==='assistant'?[]:[['assistants','조교 관리','♧']])]:
      [['overview','운영 현황','▦'],['branches','지점 관리','⌂'],['teachers','선생님 관리','♙'],['fill','반별 충원율','▥'],['audit','작업 이력','◷']];
    const current=r?parts[2]||'classes':parts[0];
    const control=admin?`<b>${E(state.user.name)}</b>`:state.rooms.length===1?`<b>${roomName(r)}</b>`:`<select id="mySchool" aria-label="소속 지점">${state.rooms.map(s=>`<option value="${s.id}" ${r.id===s.id?'selected':''}>${roomName(s)}</option>`).join('')}</select>`;
    document.body.dataset.mode=r?'teacher':'admin';
    root.innerHTML=`<header class="mast"><div class="brand"><img src="/dawon-brand.svg" alt="">다원수학 <span>${admin?'수퍼바이저':state.user.role==='assistant'?'조교':'선생님'}</span></div>
      <div class="identity">${control}${state.user.role==='assistant'?`<span>${E(state.user.name.split(' · ')[0])}</span>`:''}${button('switch','계정 전환','quiet')}</div></header>
      <div class="layout"><nav class="side" aria-label="업무 메뉴">${items.map(([path,label])=>link(scope+path,`<span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${icons[path]||icons.teachers}"/></svg></span>${label}`,current===path?'chosen':'')).join('')}
      ${admin&&r?link('overview','관리자로 복귀','return'):''}</nav>
      <main>${r?school(r):supervisor()}<p class="help foot">다원수학 체험용 · 이 브라우저에 연결된 예시 학원입니다. 실제 개인정보는 입력하지 마세요.</p></main></div>`;
    if($('lesson')){
      const group=one(r.classes,parts[3]), c=one(group.courses,parts[4]);
      if(parts[6]==='today'){
        const id=one(c.lessons,parts[5]).id;
        sessionStorage.setItem('dawon:lesson:'+id,JSON.stringify({day:state.date,op:'attendance'}));
        history.replaceState(null,'','#'+parts.slice(0,6).join('/'));
        parts=parts.slice(0,6);
      }
      renderLesson({lesson:one(c.lessons,parts[5]),students:group.ids.map(id=>one(r.students,id)),el:$('lesson'),escape,save,confirmLeave});
    }
    for(const id of ['search','classSearch'])if($(id))$(id).oninput=ev=>{
      const table=id==='search'?document.querySelector('main table.grid'):$('classes')?.querySelector('table');
      if(!table)return;
      const rows=Array.from(table.tBodies[0].rows);
      rows.forEach(row=>row.hidden=!row.textContent.toLowerCase().includes(ev.target.value.trim().toLowerCase()));
      $('noRows')?.remove();
      if(rows.every(row=>row.hidden))table.insertAdjacentHTML('afterend','<p id="noRows" class="empty">검색 결과가 없습니다.</p>');
    };
    if($('mySchool'))$('mySchool').onchange=e=>{const id=e.target.value;e.target.value=r.id;go('school/'+id)};
    if($('branch'))$('branch').onchange=e=>go(e.target.dataset.base+'/'+e.target.value);
    if($('month'))$('month').onchange=e=>{if(e.target.value&&e.target.validity.valid){sessionStorage.setItem('campus-month',e.target.value);load()}};
  }
  function popup(action,key){
    const r=state.room,g=r&&one(r.classes,parts[3]);
    let heading,html,submit='저장',extra={};
    const name=txt=>input(txt,'name');
    switch(action){
      case 'branch':heading='지점 등록';html=name('지점명')+input('주소','address');break;
      case 'assign':
        heading='선생님 배정';
        html=select('지점','branch',options(state.branches,key))+
          (state.user.branch?'':select('선생님','teacher','<option value="">새 선생님 등록</option>'+options(state.teachers)))+
          name('선생님 이름')+'<p class="help">기존 선생님을 다른 지점에 배정하면 같은 계정에 별도 학원이 생깁니다. 학생과 조교는 공유되지 않습니다.</p>';break;
      case 'assistant': heading='조교 등록';html=name('조교 이름')+'<p>이 학원의 전체 반과 수업을 함께 운영할 수 있습니다.</p>';break;
      case 'access':case 'assistantAccess':{
        const item=one(action==='access'?state.rooms:r.assistants,key);
        extra=action==='access'?{room:key,active:!item.active}:{assistant:key};
        heading=item.active?'이용 중지':'이용 재개';
        html=`<p>${action==='access'?roomName(item):E(item.name)}의 ${action==='access'?'선생님과 조교':'조교'} 접근을 ${item.active?'중지':'재개'}합니다. 기존 반과 수업 기록은 유지됩니다.</p>`;
        submit=heading;break;
      }
      case 'student':heading='학생 등록';html=name('학생 이름')+input('학교','school')+input('학년','grade','text','','placeholder="예시  고1"')+select('소속 반','group','<option value="">나중에 배정</option>'+options(r.classes));break;
      case 'enroll':{
        const s=one(r.students,key),active=!!s.periods.at(-1).end;
        heading=active?'학생 재등록':'학생 퇴원 처리';
        html=`<p>${E(s.name)} 학생을 ${active?'다시 등록합니다. 반은 반 편성에서 배정해 주세요.':'현재 반 명단에서 제외합니다. 수업 기록은 보존하며 퇴원 명단에서 재등록할 수 있습니다.'}</p>`;
        extra={student:key,active};submit=active?'재등록':'퇴원 처리';break;
      }
      case 'group':heading='반 만들기';html=name('반 이름')+select('과정','track','<option>1%</option><option>HYPER</option><option>SKY</option><option>내신</option>')+input('정원','capacity','number',30,'min="1" max="300"');break;
      case 'members':
        heading='반 편성';
        html=input('정원','capacity','number',g.capacity,'min="1" max="300"')+
          `<div class="row"><input type="search" placeholder="학생 이름·학교 검색" aria-label="학생 이름·학교 검색" id="look"><b id="chosen"></b></div>
          <div id="members">${r.students.filter(s=>!s.periods.at(-1).end).map(s=>`<label><input name="ids" type="checkbox" value="${s.id}" ${g.ids.includes(s.id)?'checked':''}>${E(s.name)} <small>${E(s.school)} ${E(s.grade)}</small></label>`).join('')||'학생 명단에서 학생을 먼저 등록하세요.'}</div>`;break;
      case 'course':heading='강의 개설';html=name('강의 이름')+`<p>${E(g.name)} · 수강생 ${g.ids.length}명</p>`;break;
      case 'session':heading='차시 추가';html=input('차시 제목','title')+input('수업일','date','date',state.date)+input('시작 시간','time','time','17:00');break;
      default:return;
    }
    dialog.innerHTML=`<form id="edit"><div class="heading"><h2 id="caption">${heading}</h2>${button('close','닫기','quiet')}</div>${html}
      <div id="formError" role="alert" hidden tabindex="-1"></div><button id="confirm" class="primary">${submit}</button></form>`;
    const form=$('edit');
    if(action==='assign'&&form.elements.teacher)form.elements.teacher.onchange=e=>{
      const field=form.elements.namedItem('name');
      field.disabled=field.parentElement.hidden=!!e.target.value;
    };
    if(action==='members'){
      const count=()=>$('chosen').textContent=dialog.querySelectorAll('input:checked').length+'명 선택';
      form.onchange=count;count();
      $('look').oninput=ev=>dialog.querySelectorAll('#members label').forEach(el=>el.hidden=!el.textContent.includes(ev.target.value.trim()));
    }
    form.onsubmit=ev=>{
      ev.preventDefault();
      const entries=new FormData(form);
      save({...Object.fromEntries(entries),...extra,action,...(action==='members'?{ids:entries.getAll('ids')}:{})});
    };
    dialog.showModal();
    dialog.querySelector('input:not([type=hidden]),select')?.focus();
  }
  document.addEventListener('click',ev=>{
    const el=ev.target.closest('[data-do],a[href^="#"]');
    if(!el||ev.ctrlKey||ev.metaKey||ev.shiftKey)return;
    ev.preventDefault();
    if(el.tagName==='A'){
      if(el.classList.contains('return')||el.closest('.side'))sessionStorage.removeItem('campus-month');
      return go(el.hash.slice(1));
    }
    const act=el.dataset.do;
    if(!confirmLeave())return;
    if(act==='close')return dialog.close();
    if(act==='reload'){dialog.close();return load()}
    if(act==='switch'){dialog.close();return choose()}
    popup(act,el.dataset.key);
  });
  dialog.oncancel=e=>{if(!confirmLeave())e.preventDefault()};
  window.addEventListener('beforeunload',e=>{if(dirty||busy){e.preventDefault();e.returnValue=true}});
  window.addEventListener('popstate',()=>{if(confirmLeave()){dialog.close();load()}else history.pushState(null,'','#'+parts.join('/'))});
  window.addEventListener('pageshow',e=>{if(e.persisted&&!dirty)load()});
  document.addEventListener('input',e=>{if(e.target.closest('#edit,.lesson-form')&&e.target.type!=='search')dirty=true});
  picker.onsubmit=async ev=>{
    ev.preventDefault();const el=ev.target;
    el.querySelector('button').disabled=true;
    try{await login(el.elements.actor.value)}catch(err){fail(err)}
    finally{el.querySelector('button').disabled=false}
  };
  load();
}
