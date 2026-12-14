
const {chromium}=require(process.env.PW_PATH||'@playwright/test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const site='https://demo.hakwonplus.com';
const out=process.env.OUTPUT||'proof';
const stage=process.env.STAGE||'private';
const version=process.env.VERSION;
const expected=process.env.STAFF_VERSION||'dawon-campus-r52';
fs.mkdirSync(out,{recursive:true});
const today=new Date(Date.now()+32400000).toISOString().slice(0,10);
async function fixture(page){
  const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'dawon-campus-'));
  for(const f of fs.readdirSync(__dirname))if(f.endsWith('.mjs')&&!f.endsWith('.test.mjs'))fs.copyFileSync(path.join(__dirname,f),path.join(tmp,f));
  fs.writeFileSync(path.join(tmp,'baseline-worker.mjs'),'export default {fetch(){throw Error("unexpected fallback")}}');
  const {handle}=await import(pathToFileURL(path.join(tmp,'demo-worker.mjs')));
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE reviews(id TEXT PRIMARY KEY,value TEXT NOT NULL,revision INTEGER NOT NULL)");
  const env={ADMIN_VERSION:'dawon-review-20261128-learner-r51',STAFF_VERSION:expected,CAMPUS:{prepare:sql=>({bind:(...values)=>({
    first:async()=>db.prepare(sql).get(...values)??null,
    run:async()=>({meta:db.prepare(sql).run(...values)})
  })})}};
  const origin=async url=>{
    if(url.includes('/api/v1/students/demo-learning/'))return Response.json({sessions:[],notices:[],counsels:[],clinics:[],school_reports:[]});
    if(url.includes('dawon-release.js'))return new Response('',{headers:{'content-type':'text/javascript'}});
    if(url.includes('dawon-brand.svg'))return new Response('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#af4608"/></svg>',{headers:{'content-type':'image/svg+xml'}});
    return new Response(null,{status:404});
  };
  await page.route('**/*',async route=>{
    const q=route.request();
    assert.equal(new URL(q.url()).origin,site);
    const response=await handle(new Request(q.url(),{method:q.method(),headers:await q.allHeaders(),body:q.postDataBuffer()}),env,origin);
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
  });
  return ()=>{db.close();fs.rmSync(tmp,{recursive:true,force:true})};
}
async function check(browser,width){
  const ctx=await browser.newContext({viewport:{width,height:900},timezoneId:'Asia/Seoul',locale:'ko-KR',serviceWorkers:'block'});
  const p=await ctx.newPage();
  p.setDefaultTimeout(stage==='private'?8000:18000);
  const errors=[];
  p.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
  p.on('response',r=>{if(r.status()>=400)console.log('HTTP',r.status(),new URL(r.url()).pathname)});
  const cleanup=stage==='private'?await fixture(p):()=>{};
  if(stage!=='private')await p.route('**/*',async route=>{
    const r=route.request(),u=new URL(r.url());
    if(u.origin!==site)return route.abort();
    if(!['GET','HEAD'].includes(r.method())&&(u.pathname!=='/campus/api'||!['directory','login','read'].includes(r.postDataJSON().type)))throw Error('readback guard');
    const headers=await r.allHeaders();
    if(stage==='stage')headers['Cloudflare-Workers-Version-Overrides']='student-planning-demo-01a17d9b="'+version+'"';
    return route.continue({headers});
  });
  const find=sel=>p.locator(sel).first();
  const click=sel=>find(sel).click();
  const text=async t=>p.getByText(t,{exact:false}).first().waitFor();
  const shot=async name=>{
    await p.waitForTimeout(220);
    await p.screenshot({path:path.join(out,`${width}-${name}.png`)});
    const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    assert(overflow<2,name+' overflow '+overflow);
  };
  const login=async(id)=>{
    await find('#login select').selectOption(id);
    await click('#login button');
    await find('main').waitFor();
  };
  const submit=async(sel='#confirm')=>{
    const done=p.waitForResponse(r=>r.url().endsWith('/campus/api')&&r.request().postDataJSON().type==='write');
    await click(sel);
    const res=await done;
    assert.equal(res.status(),200,await res.text());
    await find('#root:not([aria-busy]) main').waitFor();
    await p.waitForTimeout(90);
  };
  try{
    await p.goto(site+'/version.json');
    assert.equal(JSON.parse(await p.locator('body').innerText()).staffVersion,expected);
    await p.goto(site+'/supervisor');
    await login('hq'); await text('전 지점 운영 현황');
    await shot('supervisor');
    await click('a[href="#overview/dc"]');
    await text('대치관 운영 현황');await shot('branch');
    await click('a[href="#school/r0"]');
    await text('수정 이력이 남습니다');await shot('admin-room');
    if(stage==='private'&&width===1366){
      await click('[data-do=group]');await find('#edit input[name=name]').fill('관리자 확인반');
      await submit();await text('관리자 확인반');
      await click('.return');await click('a[href="#audit"]');await text('반 개설 · 관리자 확인반');await shot('audit');
    }
    await click('a[data-demo-app=teacher]');await login('t0');await text('내 반');
    await shot('teacher');
    await find('#mySchool').selectOption('r4');
    await find('a[href="#school/r4/classes"]').waitFor();
    assert.equal(await p.getByText('김학생 2',{exact:true}).count(),0);
    await find('#mySchool').selectOption('r0');await text('김학생 2');
    await click('a[href="#school/r0/classes/r0c0"]');await text('강의 개설');await shot('group');
    await click('a[href="#school/r0/classes/r0c0/r0c0p"]');
    await click('a[href="#school/r0/classes/r0c0/r0c0p/r0c0pl1"]');
    await find('.lesson-row').waitFor();await shot('lesson');
    if(stage==='private'){
      await click('.lesson-row label:has(input[value="지각"])');
      await submit('.lesson-form [type=submit]');
      await p.reload();await find('.lesson-row').waitFor();assert(await find('.lesson-row input[value="지각"]').isChecked());
      await click('[data-go="exam"]');
      await find('.lesson-form input[name=title]').fill('형성평가 확인');
      await submit('.lesson-form [type=submit]');
      await click('[data-go=scores]');
      await find('.lesson-score input').fill('0');
      await submit('.lesson-form [type=submit]');
      await click('[data-go=homework]');
      await find('.lesson-form input[name=title]').fill('확인 과제');
      await click('.lesson-row label:has(input[value="완료"])');
      await submit('.lesson-form [type=submit]');
      await click('[data-go=notice]');await find('.lesson-form input[name=title]').fill('확인 공지');await find('.lesson-form textarea').fill('오늘은 1강의실입니다.');
      await submit('.lesson-form [type=submit]');
      await click('[data-go=video]');await find('.lesson-form input[name=title]').fill('개념 복습');await find('.lesson-form input[name=url]').fill('https://youtu.be/ABCDEFGHIJK');
      await submit('.lesson-form [type=submit]');
    }
    for(const role of ['student','guardian']){
      await p.goto(site+'/?preview='+role+'&date='+today);
      await text('항등식과 나머지정리');await shot(role);
      if(stage==='private'){
        await text('지각');
        if(role==='student'){
          await text('0 / 100점');await text('확인 과제');await text('개념 복습');await text('확인 공지');
        }else{
          await click('.dw-guardianRecords a[href*="exam"]');await text('0 / 100점');
        }
      }
    }
    if(stage==='private'&&width===1366){
      await p.goto(site+'/teacher#school/r0/students');
      await click('[data-do=student]');
      for(const [key,value] of Object.entries({name:'체험학생',school:'가상고',grade:'고1'}))await find('#edit [name='+key+']').fill(value);
      await find('#edit [name=group]').selectOption('r0c0');
      await submit();await p.reload();await text('체험학생');
      await click('a[href="#school/r0/assistants"]');await click('[data-do=assistant]');
      await find('#edit input[name=name]').fill('실습조교');await submit();await text('실습조교');
      await click('[data-do=switch]');await login('a0');
      await click('a[href$="/today"]');
      await find('[data-go=attendance][aria-pressed=true]').waitFor();await find('.lesson-row').waitFor();
      assert(await find('.lesson-row input[value="지각"]').isChecked());
      await text('체험학생');
      await click('.lesson-row label:has(input[value="출석"])');await submit('.lesson-form [type=submit]');
      await p.goto(site+'/supervisor#audit');await text('수업조교 1');
      await click('[data-do=switch]');await login('headdc');await text('대치관 운영 현황');
      assert(!((await p.locator('main').innerText()).includes('목동관')));
    }
    assert.deepEqual(errors,[]);
    console.log(stage,width,'ok');
  }catch(e){
    console.error(width,p.url(),(await p.locator('body').innerText()).slice(0,420));
    await p.screenshot({path:path.join(out,`${width}-failure.png`)});
    throw e;
  }finally{await ctx.close();cleanup()}
}
(async()=>{
  const browser=await chromium.launch();
  try{for(const w of [1366,390,1100])await check(browser,w)}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
