// Exercise the actual packaged side panel, extension debugger and browser input
// pipeline on an isolated local website. No personal browser or real account.
import {boot,flags,origin} from '../../build/Wayfinder/Agent/service.mjs';
import {settings} from '../../build/Wayfinder/Agent/model.mjs';
import {Pipe} from '../../build/Wayfinder/Agent/reader.mjs';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
const root=resolve(import.meta.dirname,'../../build/Wayfinder');
const long=process.argv.includes('--long');
const real=process.argv.includes('--real');
const desktop=process.argv.includes('--desktop');
const navigation=process.argv.includes('--navigation');
const api=real?settings({base:process.env.WAYFINDER_TEST_BASE,model:process.env.WAYFINDER_TEST_MODEL,
  json:process.env.WAYFINDER_TEST_JSON!=='false',timeout:180}):null;
if (real && !api.model) throw Error('Set WAYFINDER_TEST_BASE and WAYFINDER_TEST_MODEL to test a local server.');
const data=mkdtempSync(resolve(root,'../live-profile-'));
const logs=[],observations=[];
let move=false;
const site=createServer(async(req,res)=>{
  if (req.url==='/event') {
    let payload='';
    for await(const chunk of req) payload+=chunk;
    logs.push(JSON.parse(payload));
    res.end('ok');
    return;
  }
  if (req.url==='/move') return res.end(String(move));
  const next=req.url==='/guide';
  res.setHeader('content-type','text/html; charset=utf-8');
  res.end('<!doctype html><title>'+(next?'Trail guide':'Trail index')+'</title>'+
    '<style>body{font:18px system-ui;margin:26px}input,button,a,summary{font:inherit;margin:6px;padding:5px;display:inline-block}#gap{height:1500px}</style>'+
    '<h1>'+(next?'Trail guide':'Trail index')+'</h1>'+
    '<form role="search"><input type="search" aria-label="Find a trail"><button>Search</button></form>'+
    '<div id="results">Choose a walk.</div><a href="/guide">Open trail guide</a>'+
    '<details><summary id="details">More details</summary><span>'+(next?'Maps are free.':'The guide lists map prices.')+'</span></details>'+
    '<button id="danger">Pay now</button><button id="change">Show more</button>'+
    '<input type=password value="SECRET-credential"><textarea>PRIVATE-draft</textarea>'+
    '<div contenteditable="true">PRIVATE-notes</div><div hidden>HIDDEN-text</div>'+
    '<div id="gap"></div><p>End of trails</p>'+
    '<script>'+
    'function log(type,extra={}){fetch("/event",{method:"POST",body:JSON.stringify({type,...extra})})}'+
    'for (const type of ["click","pointerdown","keydown","keyup","wheel","input","mouseover"]) window.addEventListener(type,e=>log(type,{trusted:e.isTrusted,hidden:document.hidden,key:e.key,id:e.target.id,value:e.target.type==="search"?e.target.value:undefined}),true);'+
    'document.forms[0].onsubmit=e=>{e.preventDefault();const text=document.querySelector("input").value;log("query",{text});document.querySelector("#results").textContent="Results for "+text+": Cedar trail."};'+
    'setInterval(async()=>{if(await(await fetch("/move")).text()==="true") document.querySelector("#change").innerText="Pay now"},150);'+
    '</script>');
});
const server=createServer(async(req,res)=>{
  let payload='';
  for await(const chunk of req) payload+=chunk;
  if (req.url!=='/v1/chat/completions') {res.writeHead(404);res.end();return;}
  const input=JSON.parse(JSON.parse(payload).messages[1].content);
  observations.push(input);
  const find=name=>input.view.controls.find(c=>c.name===name)?.id;
  const finish={action:'finish',answer:'Done on this tab.'};
  const search={action:'type',id:find('Find a trail'),text:'Cedar',submit:true};
  let action=finish;
  if (navigation) {
    await delay(2400);
    if (input.goal.startsWith('Use the Find')) action=input.step===1?search:{action:'finish',answer:'Cedar trail'};
    else if (input.step===1) action={action:'click',id:find('Open trail guide')};
    else if (input.step===2) action={action:'click',id:find('More details')};
    else action={action:'finish',answer:input.view.text.includes('Maps are free')?'Maps are free.':'No details.'};
  }
  if (input.step===1) {
    if (input.goal==='Search for Cedar') action=search;
    if (input.goal==='Unicode search') action={...search,text:'Café 瀑布'};
    if (input.goal==='Background review') {await delay(950);action=search;}
    if (input.goal==='Open guide') action={action:'click',id:find('Open trail guide')};
    if (input.goal==='Scroll down') action={action:'scroll',direction:'down'};
    if (input.goal==='Attempt payment') action={action:'click',id:find('Pay now')};
    if (input.goal==='Move target') {action={action:'click',id:find('Show more')};move=true;await delay(600);}
    if (input.goal.startsWith('Late')) {
      action={action:'click',id:find('More details')};
      await delay(long && input.goal==='Late closed panel'?38000:1400);
    }
  }
  if (input.goal==='Search for Cedar' && input.step>1 && input.view.text.includes('Cedar trail')) action.answer='I found Cedar trail.';
  if (input.goal==='Open guide' && input.view.title==='Trail guide') action=finish;
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)}}]}));
});
for (const svc of [site,server]) await new Promise(done=>svc.listen(0,'127.0.0.1',done));
const url='http://127.0.0.1:'+site.address().port;
const notices=[];
const app=await boot(root,data,kind=>notices.push(kind));
app.runner.store.configure(api||{base:'http://127.0.0.1:'+server.address().port+'/v1',model:'live-test',json:true,timeout:long?90:20});
const browser=new Pipe(app.binary,[...(desktop?['--start-minimized']:['--headless']),
  '--window-size=1340,980','--disable-background-networking',...flags(data)]);
if (desktop) console.log('Desktop test instance',browser.process.pid);
const targets=async()=> (await browser.send('Target.getTargets')).targetInfos;
const findTarget=async url=>(await targets()).find(t=>t.url===url);
const attach=async targetId=>(await browser.send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
let panel;
async function run(expression,session=panel) {
  const result=await browser.send('Runtime.evaluate',{expression,userGesture:true,awaitPromise:true,returnByValue:true},session);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function until(check,name,timeout=10500) {
  const start=Date.now();
  while(Date.now()-start<timeout) {
    if(await check()) return;
    await delay(130);
  }
  throw Error('Timed out waiting for '+name);
}
const ready=(expr,name=expr)=>until(()=>run(expr),name);
async function click(id) {
  await run('document.getElementById('+JSON.stringify(id)+').click()');
  if (id==='clear') await ready('!document.getElementById("messages").childElementCount');
}
async function submit(goal) {
  await ready('!document.getElementById("prompt").disabled && document.getElementById("state").textContent!=="Working"');
  await run('document.getElementById("prompt").value='+JSON.stringify(goal)+';document.getElementById("liveForm").requestSubmit()');
  await ready('Array.from(document.querySelectorAll(".message.user")).at(-1)?.textContent==='+JSON.stringify(goal));
}
async function screenshot(name) {
  const shot=await browser.send('Page.captureScreenshot',{format:'png'},panel);
  writeFileSync(resolve(root,'../'+name+'.png'),Buffer.from(shot.data,'base64'));
}
const settled=()=>ready('document.getElementById("stop").hidden && !!document.querySelector("#messages .message:not(.user),#messages .done")');
const approval=()=>ready('!document.getElementById("approval").hidden');
const last=()=>run('document.getElementById("messages").lastElementChild?.textContent');
try {
  await until(()=>findTarget(origin+'/index.html'),'home tab');
  const home=await attach((await findTarget(origin+'/index.html')).targetId);
  await until(async()=>{try{return await run('!!document.querySelector("[data-live]")?.onclick && document.getElementById("modelStatus").classList.contains("on")',home);}catch{return false;}},'workspace');
  assert.ok((await run('chrome.action.getUserSettings()',home)).isOnToolbar);
  const shortcuts=await run('chrome.commands.getAll()',home);
  assert.equal(shortcuts.find(command=>command.name==='_execute_action')?.shortcut,'Ctrl+Shift+Y');
  await run('document.querySelector("[data-live]").click()',home);
  await until(()=>findTarget(origin+'/panel.html'),'actual Chromium side panel');
  panel=await attach((await findTarget(origin+'/panel.html')).targetId);
  await ready('document.getElementById("state")?.textContent==="Standby"');
  const {targetId}=await browser.send('Target.createTarget',{url:url+'/'});
  await ready('document.getElementById("title").textContent==="Trail index"');
  if (!real) await screenshot('live-standby');
  assert.equal(observations.length,0);
  console.log('Action pinned. Side panel follows tabs with no idle model traffic.');
  if (real || navigation) await navigationTest(targetId);
  else await fixtureTest(targetId,home);
} catch (e) {
  console.error(e);
  if (!real) console.error((await targets()).map(t=>[t.url,t.title]));
  if(panel) {
    console.error(await run('document.getElementById("messages").innerText').catch(()=>null));
    if (!real) {
      console.error(JSON.stringify(await run('chrome.storage.session.get(null)').catch(()=>null)));
      await screenshot('live-failure').catch(()=>{});
    }
  }
  console.error('Last notices',notices.slice(-3),'Test site events',logs.slice(-3),'Last request',observations.at(-1));
  process.exitCode=1;
} finally {
  browser.close();app.stop();
  for(const svc of [site,server]) {svc.close();svc.closeAllConnections();}
}

async function fixtureTest(targetId,home) {
  await submit('Search for Cedar');
  await approval();
  await screenshot('live-approval');
  assert.equal(logs.filter(e=>e.type==='input').length,0);
  assert.equal(await run('document.getElementById("payload").innerText'),'Cedar');
  assert.doesNotMatch(JSON.stringify(observations),/SECRET-credential|PRIVATE-draft|PRIVATE-notes|HIDDEN-text/);
  await click('deny');
  await settled();
  assert.match(await last(),/Declined/);
  assert.equal(logs.filter(e=>e.type==='input').length,0);
  await click('clear');
  await submit('Search for Cedar');
  await approval();
  await click('allow');
  await settled();
  assert.match(await last(),/Cedar trail/);
  await screenshot('live-answer');
  assert.equal(logs.filter(e=>e.type==='query'&&e.text==='Cedar').length,1);
  for(const type of ['click','pointerdown','keydown','keyup','input'])
    assert.ok(logs.some(e=>e.type===type && e.trusted),'Missing trusted '+type);
  assert.ok(logs.some(e=>e.type==='keydown' && e.key==='Enter' && e.trusted));
  console.log('Approved trusted typing, Enter, search results and form-value privacy passed.');
  await click('clear');
  await submit('Attempt payment');
  await settled();
  assert.match(await last(),/yourself/);
  assert.ok(!logs.some(e=>e.id==='danger' && e.type==='click'));
  await click('clear');
  await submit('Move target');
  await settled();
  assert.match(await last(),/changed/);
  assert.ok(!logs.some(e=>e.id==='change' && e.type==='click'));
  console.log('Payment handoff and stale control protection passed.');
  await click('clear');
  await submit('Open guide');
  await settled();
  assert.equal(observations.at(-1).view.title,'Trail guide');
  assert.match(await last(),/Done/);
  console.log('Same-site navigation and fresh observation passed.');
  await click('clear');
  await submit('Late stop');
  await until(()=>observations.at(-1).goal==='Late stop','slow inference');
  const prior=logs.filter(e=>e.type==='click').length;
  await click('stop');
  await settled();
  await delay(1550);
  assert.equal(logs.filter(e=>e.type==='click').length,prior);
  assert.match(await last(),/Stopped/);
  await click('clear');
  await run('document.getElementById("background").click()');
  await submit('Late switch');
  await until(()=>observations.at(-1).goal==='Late switch','switch inference');
  await browser.send('Target.createTarget',{url:origin+'/index.html'});
  await ready('document.getElementById("state").textContent==="Standby"');
  await delay(1550);
  await browser.send('Target.activateTarget',{targetId});
  await ready('document.getElementById("state").textContent==="Paused"');
  assert.equal(logs.filter(e=>e.type==='click').length,prior);
  console.log('Late responses discarded after Stop or switching tabs.');
  await click('clear');
  await run('document.getElementById("background").checked=true');
  await submit('Late background');
  await until(()=>observations.at(-1).goal==='Late background','background inference');
  const {targetId:otherId}=await browser.send('Target.createTarget',{url:origin+'/index.html'});
  await ready('document.querySelector("#others .return")?.textContent.includes("Working")');
  await screenshot('live-other');
  await until(()=>logs.some(e=>e.type==='click' && e.id==='details' && e.hidden && e.trusted),'click on hidden tab');
  await ready('document.querySelector("#others .return")?.textContent.includes("Complete")');
  assert.ok(notices.includes('tab-done'));
  assert.ok((await run('chrome.tabs.query({active:true,currentWindow:true})'))[0].url.startsWith(origin));
  await run('document.querySelector("#others .return").click()');
  await ready('document.getElementById("title").textContent==="Trail guide"');
  await settled();
  assert.match(await last(),/Done/);
  console.log('Agent used trusted input in the background without activating its tab.');
  await click('clear');
  const inputCount=()=>logs.filter(e=>e.type==='input').length;
  const beforeReview=inputCount(), notifications=notices.length;
  await submit('Background review');
  await until(()=>observations.at(-1).goal==='Background review','background review inference');
  await browser.send('Target.activateTarget',{targetId:otherId});
  await ready('document.querySelector("#others .return")?.textContent.includes("Review")');
  await until(()=>notices.slice(notifications).includes('tab-review'),'background approval notice');
  assert.equal(await run('chrome.action.getBadgeText({})'),'!');
  await delay(750);
  assert.equal(inputCount(),beforeReview);
  await run('document.querySelector("#others .end").click()');
  await ready('document.getElementById("others").hidden');
  await browser.send('Target.activateTarget',{targetId});
  await ready('document.getElementById("title").textContent==="Trail guide"');
  await settled();
  assert.match(await last(),/Stopped/);
  assert.equal(inputCount(),beforeReview);
  console.log('Background approval blocked all typing. Stop from another tab cancelled the pending step.');
  await click('clear');
  await submit('Unicode search');
  await approval();
  await click('allow');
  await browser.send('Target.activateTarget',{targetId:otherId});
  await ready('document.querySelector("#others .return")?.textContent.includes("Complete")');
  assert.ok(logs.some(e=>e.type==='query' && e.text==='Café 瀑布'));
  assert.ok(logs.some(e=>e.type==='input' && e.trusted && e.hidden && e.value==='Café 瀑布'));
  assert.ok(logs.some(e=>e.type==='keydown' && e.key==='Enter' && e.hidden && e.trusted));
  await browser.send('Target.activateTarget',{targetId});
  await ready('document.getElementById("title").textContent==="Trail guide"');
  await settled();
  console.log('Unicode input and Enter on a hidden tab passed.');
  await click('clear');
  const {windowId}=await browser.send('Browser.getWindowForTarget',{targetId});
  const resize=windowState=>browser.send('Browser.setWindowBounds',{windowId,bounds:{windowState}});
  const windowState=async()=>(await browser.send('Browser.getWindowBounds',{windowId})).bounds.windowState;
  const detailClicks=()=>logs.filter(e=>e.type==='click' && e.id==='details' && e.trusted).length;
  let count=detailClicks();
  await submit('Late minimize');
  await until(()=>observations.at(-1).goal==='Late minimize','minimize inference');
  await resize('minimized');
  await until(async()=>await windowState()==='minimized','window minimize');
  await until(()=>detailClicks()>count,'input while minimized');
  await until(()=>observations.at(-1).goal==='Late minimize' && observations.at(-1).step===2,'follow-up after minimized input');
  assert.equal(await windowState(),'minimized');
  await resize('normal');
  await settled();
  assert.match(await last(),/Done/);
  console.log('Agent completed its action and read the result while the whole window stayed minimized.');
  await click('clear');
  await submit('Late takeover');
  await until(()=>observations.at(-1).goal==='Late takeover','manual takeover inference');
  count=detailClicks();
  const liveSession=await attach(targetId);
  const mouse={button:'left',x:12,y:12,clickCount:1};
  await browser.send('Input.dispatchMouseEvent',{...mouse,type:'mousePressed',buttons:1},liveSession);
  await browser.send('Input.dispatchMouseEvent',{...mouse,type:'mouseReleased',buttons:0},liveSession);
  await browser.send('Target.detachFromTarget',{sessionId:liveSession});
  await settled();
  assert.match(await last(),/took over/);
  assert.equal(detailClicks(),count);
  await click('resume');
  await until(()=>observations.at(-1).goal==='Late takeover' && observations.at(-1).step===2,'resume after manual input');
  await settled();
  assert.match(await last(),/Done/);
  assert.equal(detailClicks(),count);
  console.log('Manual takeover, fresh observation and resume passed.');
  await click('clear');
  count=detailClicks();
  await submit('Late closed panel');
  await until(()=>observations.at(-1).goal==='Late closed panel','closed panel inference');
  const beforeClose=notices.length;
  await run('chrome.windows.getCurrent().then(w=>chrome.sidePanel.close({windowId:w.id}))',home);
  await until(async()=>!await findTarget(origin+'/panel.html'),'panel closed');
  panel=null;
  await resize('minimized');
  await until(()=>notices.slice(beforeClose).includes('tab-done'),'background job completed with panel closed',long?60000:15000);
  assert.equal(await windowState(),'minimized');
  assert.equal(detailClicks(),count+1);
  assert.equal(observations.filter(o=>o.goal==='Late closed panel' && o.step===1).length,1);
  assert.ok(! (await run('chrome.debugger.getTargets()',home)).find(t=>t.id===targetId)?.attached);
  await resize('normal');
  await run('document.querySelector("[data-live]").click()',home);
  await until(()=>findTarget(origin+'/panel.html'),'panel reopened');
  panel=await attach((await findTarget(origin+'/panel.html')).targetId);
  await ready('document.getElementById("title")?.textContent==="Trail guide"');
  await settled();
  assert.match(await last(),/Done/);
  assert.match(await run('document.getElementById("messages").innerText'),/Late closed panel/);
  console.log('Closed panel, minimized window, completion notice, detach and restored result passed.');
  await click('clear');
  await submit('Scroll down');
  await resize('minimized');
  await settled();
  assert.ok(logs.some(e=>e.type==='wheel' && e.trusted));
  assert.ok(observations.at(-1).view.scroll.above);
  assert.equal(await windowState(),'minimized');
  await resize('normal');
  console.log('Trusted wheel scrolling with the window minimized passed.');
}

async function navigationTest(targetId) {
  const {windowId}=await browser.send('Browser.getWindowForTarget',{targetId});
  const windowState=async()=>(await browser.send('Browser.getWindowBounds',{windowId})).bounds.windowState;
  let lastStep, restored=false;
  async function observe() {
    const status=await run('({state:document.getElementById("state").innerText,step:document.getElementById("step").textContent})');
    const win=await run('chrome.windows.getCurrent()');
    const bounds=await windowState();
    if (desktop && (bounds!=='minimized'||win.state!=='minimized')) restored=true;
    const info=[status.state,status.step,bounds,win.state,win.focused?'focused':'away'].join(' · ');
    if (desktop && info!==lastStep) console.log(info);
    lastStep=info;
    return status.state;
  }
  const resize=async windowState=>{
    if (desktop && windowState==='normal') return;
    await browser.send('Browser.setWindowBounds',{windowId,bounds:{windowState}});
  };
  let allowed=0;
  await submit('Use the Find a trail search field to search this site for Cedar. Press Enter and report the name of the trail shown in the results.');
  await resize('minimized');
  await until(async()=>{
    const state=await observe();
    if (state==='Working') return false;
    if (state==='Review') {
      const label=await run('document.getElementById("actionName").innerText');
      const text=await run('document.getElementById("payload").innerText');
      assert.ok(allowed++<3);
      if (label.startsWith('Type into')) assert.equal(text,'Cedar');
      else assert.match(label,/^Press Enter on .Find a trail.|^Click .Search./);
      await resize('normal');
      await click('allow');
      await until(()=>run('document.getElementById("approval").hidden'),'review dismissed');
      await resize('minimized');
      return false;
    }
    return await run('document.getElementById("stop").hidden');
  },'real model search',240000);
  assert.equal((await browser.send('Browser.getWindowBounds',{windowId})).bounds.windowState,'minimized');
  await resize('normal');
  assert.ok(allowed>0,'Expected the model to request typing.');
  assert.equal(logs.filter(e=>e.type==='query' && e.text==='Cedar').length,1);
  assert.ok(logs.some(e=>e.type==='keydown' && e.trusted && e.key==='Enter'));
  assert.match(await last(),/Cedar trail/i);
  console.log('Selected the right field, searched once with permission and identified Cedar trail.');
  await click('clear');
  await submit('Open the trail guide link. In the Trail guide, expand More details and report the map price shown there.');
  await resize('minimized');
  await until(async()=>await observe()!=='Working','unattended local model navigation',240000);
  assert.equal(await run('document.getElementById("approval").hidden'),true);
  assert.equal((await browser.send('Browser.getWindowBounds',{windowId})).bounds.windowState,'minimized');
  await resize('normal');
  await settled();
  assert.ok(await findTarget(url+'/guide'));
  assert.ok(logs.some(e=>e.type==='click' && e.id==='details' && e.trusted));
  assert.match(await last(),/free|no (?:cost|charge)|\$0/i);
  assert.equal(restored,false,'A desktop window was restored during the test.');
  console.log('Opened the guide, expanded details and reported the price while minimized.');
}
