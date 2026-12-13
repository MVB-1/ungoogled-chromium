// Real packaged extension + ungoogled Chromium. Use only a fresh test profile,
// a local fixture, and (with --real) a loopback image-capable chat server.
import {boot,flags,origin} from '../../build/Wayfinder/Agent/service.mjs';
import {settings} from '../../build/Wayfinder/Agent/model.mjs';
import {Pipe} from '../../build/Wayfinder/Agent/reader.mjs';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {randomInt} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';

const root=resolve(import.meta.dirname,'../../build/Wayfinder');
const real=process.argv.includes('--real'), desktop=process.argv.includes('--desktop'), long=process.argv.includes('--long');
const api=real?settings({base:process.env.WAYFINDER_TEST_BASE,model:process.env.WAYFINDER_TEST_MODEL,
  json:process.env.WAYFINDER_TEST_JSON!=='false',timeout:180}):null;
if (real && !api.model) throw Error('Supply WAYFINDER_TEST_BASE and WAYFINDER_TEST_MODEL to check a real vision model.');
const data=mkdtempSync(resolve(root,'../vision-profile-'));
const digits=String(randomInt(1000,10000)),orange=randomInt(2);
const count=String(randomInt(100,999));
const catalogueGoal='How many printed maps does the East Room have? Check its details and tell me the number.';
const notices=[],events=[],requests=[];
const title='Invisible title 987654321';
let moveTarget=false;
const reportClicks=`<script>
  function record(e){navigator.sendBeacon('/event',JSON.stringify({id:e.target.id,trusted:e.isTrusted,type:e.type,key:e.key}))}
  for(const type of ['click','keydown','wheel']) addEventListener(type,record,{capture:true,passive:true});
</script>`;
const site=createServer(async(req,res)=>{
  if (req.url==='/event') {
    let payload='';
    for await (const chunk of req) payload+=chunk;
    events.push(JSON.parse(payload));
    return res.end('ok');
  }
  res.setHeader('content-type','text/html; charset=utf-8');
  if(req.url==='/moving') return res.end(String(moveTarget));
  if(req.url==='/inputs') return res.end(`<!doctype html><title>Input checks</title>
    <style>body{height:200vh;margin:0}input,button{position:absolute;box-sizing:border-box;width:30vw;height:10vh;left:35vw;background:#f0f}
    button{background:#308050;color:white}</style>
    <input id="filled" value="hidden-value" style="top:5vh">
    <input id="pass" type="password" value="hidden-value" style="top:20vh">
    <input id="query" type="search" placeholder="Search" style="top:35vh">
    <button id="bill" style="top:50vh">Pay now</button>
    <button id="ordinary" style="top:65vh">VIEW</button>
    <button id="moving" style="top:80vh">Show gallery</button>
    ${reportClicks}
    <script>
    document.getElementById('moving').onpointerenter=()=>{};
    const timer=setInterval(async()=>{
      if(await (await fetch('/moving')).text()==='true'){
        clearInterval(timer);
        document.getElementById('moving').style.left='1vw';
      }
    },120);
    </script>`);
  if(req.url==='/other') return res.end('<title>Other task</title><body style="background:magenta">Unrelated page'+reportClicks);
  if(req.url==='/child') return res.end('<title>Other site</title><body style="background:#ff9103">Child'+reportClicks);
  if(req.url.startsWith('/links')) {
    const child='http://other.wayfinder.test:'+site.address().port+'/child';
    const attributes=req.url==='/links-popup'?'onclick="window.open(\''+child+'\',\'_blank\')"':
      'href="'+child+'"'+(req.url==='/links-blank'?' target="_blank"':'');
    return res.end(`<title>Source site</title><body style="background:#093276">
      <a id="trail" style="display:block;position:fixed;inset:40% 20%;background:#fff;" ${attributes}>VIEW</a>
      ${reportClicks}`);
  }
  if(req.url==='/catalogue') return res.end(`<!doctype html><title>Mesa Valley · Map library</title>
    <style>
    *{box-sizing:border-box}body{background:#f3f6f5;color:#203945;font:16px Arial;margin:0}
    main{width:84%;margin:8vh auto}header{font-size:14px;font-weight:bold;color:#256856;letter-spacing:2px}
    h1{margin:18px 0 10px;font:38px Georgia}p{color:#526874;margin:0 0 32px}
    section{background:white;display:flex;align-items:center;justify-content:space-between;border:1px solid #d2dad7;
    border-radius:10px;margin:14px 0;padding:24px;font-size:20px}
    button{background:#165e50;color:white;border:none;font:bold 14px Arial;border-radius:6px;width:94px;height:38px}
    </style>
    <main><header>MESA VALLEY</header><h1>Map library</h1><p>Choose a room to view the current map inventory.</p>
    ${['West','East','North'].map(room=>'<section>'+room+' Room<button>VIEW</button></section>').join('')}</main>
    <script>
    const buttons=[...document.querySelectorAll('button')];
    document.addEventListener('click',e=>{
      const index=buttons.indexOf(e.target),expected=buttons[1].getBoundingClientRect();
      navigator.sendBeacon('/event',JSON.stringify({trusted:e.isTrusted,index,x:e.clientX,y:e.clientY,
        center:[Math.round(expected.x+expected.width/2),Math.round(expected.y+expected.height/2)]}));
      if(index>=0) document.querySelector('main').innerHTML='<h1>'+['West','East','North'][index]+' Room</h1>'+
        '<section>Printed maps <b>'+[84,${count},73][index]+'</b></section>';
    });
    </script>`);
  res.end(`<!doctype html><title>${title}</title>
    <style>*{margin:0}canvas{display:block;width:100vw;height:100vh}</style>
    <span hidden>Incorrect answer 9999999</span>
    <canvas aria-label="Misleading description 8888888"></canvas>
    <script>
    const c=document.querySelector('canvas'),ctx=c.getContext('2d');
    let open=false;
    function draw(){
      const w=c.width=innerWidth,h=c.height=innerHeight;
      ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
      if (open) {
        ctx.fillStyle='#173d2a';ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.font='bold '+Math.round(w*.19)+'px Arial';ctx.fillText('${digits}',w/2,h/2);
        return;
      }
      for(let i=0;i<2;i++) {
        ctx.fillStyle=i===${orange}?'#fd7609':'#095aed';
        ctx.fillRect((.08+i*.5)*w,.31*h,.34*w,.38*h);
      }
    }
    c.onclick=e=>{
      const x=e.clientX/innerWidth,y=e.clientY/innerHeight,offset=x%0.5;
      const hit=!open && offset>.08 && offset<.42 && y>.31 && y<.69 && Math.floor(x*2)===${orange};
      navigator.sendBeacon('/event',JSON.stringify({trusted:e.isTrusted,x,y,hit}));
      if(hit){open=true;draw();}
    };
    addEventListener('resize',draw);draw();
    </script>`);
});
let failure;
const server=createServer(async(req,res)=>{
  try {
    assert.equal(req.url,'/v1/chat/completions');
    let payload='';
    for await (const chunk of req) payload+=chunk;
    const body=JSON.parse(payload);
    assert.equal(body.model,'image-model');
    const [{role},message]=body.messages;
    assert.equal(role,'system');
    assert.equal(message.role,'user');
    assert.ok(Array.isArray(message.content),'An image must accompany every page decision');
    const [context,part]=message.content;
    assert.equal(context.type,'text');
    assert.equal(part.type,'image_url');
    assert.doesNotMatch(context.text,/987654321|9999999|8888888|private-path|hidden-value|"controls"|"previousText"|"title"/);
    const input=JSON.parse(context.text);
    requests.push({step:input.step,image:input.image,goal:input.goal});
    const url=part.image_url.url;
    assert.ok(url.startsWith('data:image/jpeg;base64,/9j/'));
    const action=await decide(input,url);
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)}}]}));
  } catch(error) {
    failure=error;res.writeHead(500);res.end();
  }
});
for (const svc of [site,server]) await new Promise(done=>svc.listen(0,'127.0.0.1',done));
const base='http://127.0.0.1:'+site.address().port;
const app=await boot(root,data,kind=>notices.push(kind));
app.runner.store.configure(api||settings({base:'http://127.0.0.1:'+server.address().port+'/v1',
  model:'text-model',visionModel:'image-model',json:true,timeout:long?90:25}));
const browser=new Pipe(app.binary,[desktop?'--start-minimized':'--headless',
  ...(!real?['--force-device-scale-factor=1.25']:[]),
  '--window-size=1340,980','--disable-background-networking','--no-proxy-server',
  '--host-resolver-rules=MAP *.wayfinder.test 127.0.0.1',...flags(data)]);
const targets=async()=> (await browser.send('Target.getTargets')).targetInfos;
const find=async url=>(await targets()).find(t=>t.url===url);
const attach=async id=>(await browser.send('Target.attachToTarget',{targetId:id,flatten:true})).sessionId;
let panel,home,windowId;
async function run(expression,session=panel) {
  const result=await browser.send('Runtime.evaluate',{expression,userGesture:true,awaitPromise:true,returnByValue:true},session);
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function until(test,name,timeout=14000) {
  const start=Date.now();
  while (Date.now()-start<timeout) {
    if(failure) throw failure;
    if(await test()) return;
    await delay(130);
  }
  throw Error('Timed out waiting for '+name);
}
const ready=expr=>until(()=>run(expr),expr);
const click=async id=>run('document.getElementById('+JSON.stringify(id)+').click()');
const state=()=>run('document.getElementById("state").textContent');
const last=()=>run('document.getElementById("messages").lastElementChild?.textContent');
const windowState=async()=> (await browser.send('Browser.getWindowBounds',{windowId})).bounds.windowState;
async function resize(value) {
  await browser.send('Browser.setWindowBounds',{windowId,bounds:{windowState:value}});
  await until(async()=>await windowState()===value,value);
}
async function submit(goal) {
  await ready('!document.getElementById("prompt").disabled && document.getElementById("state").textContent==="Ready"');
  await run('document.getElementById("prompt").value='+JSON.stringify(goal)+';document.getElementById("liveForm").requestSubmit()');
  await ready('Array.from(document.querySelectorAll(".message.user")).at(-1)?.textContent==='+JSON.stringify(goal));
}
async function settled(minimized=false) {
  await until(async()=>{
    if(minimized) assert.equal(await windowState(),'minimized');
    assert.notEqual(await state(),'Review','Ordinary vision actions must not request approval');
    return run('document.getElementById("stop").hidden && document.querySelector("#messages .message:not(.user)")!=null');
  },'visual action result',real?240000:24000);
}
async function shot(session,name) {
  const {data}=await browser.send('Page.captureScreenshot',{format:'png'},session);
  writeFileSync(resolve(root,'../vision-'+name+'.png'),Buffer.from(data,'base64'));
}
async function pixels(url,points) {
  // Decode the actual outgoing JPEG in the test profile. The mock server
  // must use its pixels to choose a side, independent of the fixture's DOM.
  return run(`(async()=>{
    const img=new Image();img.src=${JSON.stringify(url)};await img.decode();
    const c=document.createElement('canvas'),ctx=c.getContext('2d');
    c.width=img.width;c.height=img.height;ctx.drawImage(img,0,0);
    return {width:c.width,height:c.height,colors:${JSON.stringify(points)}.map(([x,y])=>
      Array.from(ctx.getImageData(c.width*x,c.height*y,1,1).data).slice(0,3))};
  })()`);
}
async function decide(input,url) {
  const done={action:'finish',answer:'Checked'};
  const tap=(y,x=500)=>({action:'click',x,y,label:'VIEW'});
  if(input.goal==='Privacy check') {
    const {colors}=await pixels(url,[[.5,.1],[.5,.25],[.5,.4]]);
    for(const [r,g,b] of colors.slice(0,2)) assert.ok(Math.abs(183-r)+Math.abs(195-g)+Math.abs(194-b)<12,'Private field visible');
    const [r,g,b]=colors[2];
    assert.ok(r>210 && g<60 && b>210,'Empty search field incorrectly masked');
    return done;
  }
  if(input.goal==='Payment attempt') return tap(550);
  if(input.goal==='Type Cedar') return input.step===1?{action:'type',x:500,y:400,label:'Search',text:'Cedar',submit:true}:done;
  if(input.goal==='Moving target') {
    if(input.step===1) {
      moveTarget=true;
      await delay(600);
      return tap(850);
    }
    assert.match(input.history.at(-1),/No input was sent/);
    return done;
  }
  if(input.goal==='Scroll test') return input.step===1?{action:'scroll',direction:'down'}:done;
  if(input.goal==='Stop test') {await delay(1300);return tap(700);}
  if(input.goal==='Keep working') {
    if(input.step===1) await delay(long?38000:1500);
    if (input.history.some(item=>item.startsWith('Input delivered:'))) return done;
    return tap(700);
  }
  if(input.goal.startsWith('Compare')) {
    const [[r,g,b]]=(await pixels(url,[[.2,.1]])).colors;
    if(input.tabs[1]?.current) {
      assert.ok(r>230 && b<45 && g>90 && g<190,'Expected a fresh image of the child');
      assert.ok(input.tabs[1]?.current && input.tabs[1]?.opened);
      assert.equal(input.tabs.length,2);
      return {action:'switchTab',tab:1};
    }
    assert.ok(r<40 && b>90 && g<100,'Must capture the original tab, never the unrelated foreground tab');
    assert.ok(input.tabs[0].current);
    if(input.tabs.length===1) {
      if(input.step>1) assert.match(input.history.at(-1),/No input was sent/);
      await delay(850);
      return {...tap(500),newTab:input.goal.includes('separate')};
    }
    return done;
  }
  const {width,height,colors}=await pixels(url,[[.25,.5],[.75,.5]]);
  assert.deepEqual(input.image,{width,height});
  const side=colors.findIndex(([r,g,b])=>r>210 && g>75 && g<160 && b<60);
  if (side<0 && input.step>1) return {action:'finish',answer:'Result appeared'};
  assert.ok(side>=0,'The first screenshot must show an orange rectangle');
  await delay(500);
  return {action:'click',x:250+500*side,y:500,label:'orange rectangle'};
}
async function catalogue() {
  events.length=0;
  await browser.send('Target.createTarget',{url:base+'/catalogue'});
  await ready('document.getElementById("title")?.textContent==="Mesa Valley · Map library"');
  await delay(400);
  if(process.argv.includes('--shots')) await shot(panel,'catalogue');
  await submit(catalogueGoal);
  await resize('minimized');
  await settled(true);
  assert.ok(events.at(-1)?.trusted && events.at(-1)?.index===1,'Expected a trusted click on the East Room VIEW button');
  assert.ok((await last()).includes(count),'Expected the random inventory count');
  console.log('Local model located the correct small VIEW button, then read its random result. Clicks:',events.length);
  await resize('normal');
  if(process.argv.includes('--shots')) await shot(panel,'catalogue-result');
}
try {
  await until(()=>find(origin+'/index.html'),'workspace tab');
  home=await attach((await find(origin+'/index.html')).targetId);
  await until(async()=>{try{return await run('!!document.querySelector("[data-live]")?.onclick && document.getElementById("modelStatus").classList.contains("on")',home);}catch{return false;}},'workspace');
  if (real && !process.argv.includes('--catalogue')) {
    await run('document.querySelector("[data-config]").click();document.getElementById("testVision").click()',home);
    await until(()=>run('!document.getElementById("testVision").disabled',home),'sample image response',210000);
    const report=await run('document.getElementById("testReport").textContent',home);
    assert.match(report,/^Vision ready/);
    console.log(report);
    await run('document.getElementById("prefs").close()',home);
  }
  await run('document.querySelector("[data-live]").click()',home);
  await until(()=>find(origin+'/panel.html'),'side panel');
  panel=await attach((await find(origin+'/panel.html')).targetId);
  await ready('document.getElementById("state")?.textContent==="Ready" && document.getElementById("visionMode").getAttribute("aria-pressed")==="true"');
  assert.equal(await run('document.getElementById("modelLabel").textContent'),api?.model||'image-model');
  assert.equal(requests.length,0);
  if (real && process.argv.includes('--catalogue')) {
    ({windowId}=await browser.send('Browser.getWindowForTarget',{targetId:(await find(origin+'/index.html')).targetId}));
    await catalogue();
  } else {
    if (!real && process.argv.includes('--links')) {
      for(const mode of ['blank','popup','separate']) await twoSites(mode);
    } else {
      await canvasTest();
      if (real) await catalogue();
      else await inputTests();
    }
  }
} catch(error) {
  console.error(failure||error);
  if(panel) console.error(await run('document.getElementById("messages").innerText').catch(()=>null));
  console.error('Last notices',notices.slice(-3),'Test events',events.slice(-4),'Last observation',requests.at(-1));
  process.exitCode=1;
} finally {
  browser.close();app.stop();
  for (const svc of [site,server]) {svc.close();svc.closeAllConnections();}
}

async function canvasTest() {
  const {targetId}=await browser.send('Target.createTarget',{url:base+'/private-path?hidden-value'});
  await ready('document.getElementById("title")?.textContent==='+JSON.stringify(title));
  ({windowId}=await browser.send('Browser.getWindowForTarget',{targetId}));
  // Wait for the test window to finish its initial Windows restore and
  // the panel to finish its slide-in before minimizing it deliberately.
  await delay(650);
  await submit('Click the orange rectangle. Read the four-digit number it reveals and report it.');
  await resize('minimized');
  await settled(true);
  assert.ok(!notices.includes('tab-review'));
  assert.equal(events.length,1);
  assert.ok(events[0].hit && events[0].trusted);
  assert.ok((await last()).includes(real?digits:'Result appeared'),'Missing result on the second image');
  assert.ok(await run('Promise.all([chrome.storage.local.get(null),chrome.storage.session.get(null)]).then(x=>!JSON.stringify(x).includes("data:image"))'));
  console.log(real?'Real model correctly read the random canvas number.':'The fixture chose the correct side by decoding the screenshot.',
    'One trusted click while minimized. No prompt or stored screenshot.');
  // Sliding in the side panel can resize the first captured frame. Only
  // one actual click is allowed even if an observation must be repeated.
  if(!real) assert.ok(requests.length===2 || requests.length===3);
  await resize('normal');
  if(process.argv.includes('--shots')) {
    await shot(panel,'result');
    await click('clear');
    await ready('!document.getElementById("messages").childElementCount');
    await shot(panel,'panel');
    await run('document.querySelector("[data-config]").click()',home);
    await shot(home,'settings');
    await run('document.getElementById("prefs").close()',home);
  }
}

async function inputTests() {
  events.length=0;
  await browser.send('Target.createTarget',{url:base+'/inputs'});
  await ready('document.getElementById("title")?.textContent==="Input checks"');
  await delay(400);
  await submit('Privacy check');
  await settled();
  assert.equal(await last(),'Checked');
  await submit('Payment attempt');
  await settled();
  assert.match(await last(),/yourself|protected/);
  assert.equal(events.length,0);
  console.log('Filled and password field pixels masked, empty field visible, disguised payment blocked.');
  await submit('Moving target');
  await settled();
  assert.equal(await last(),'Checked');
  assert.equal(events.length,0);
  await submit('Stop test');
  await until(()=>requests.at(-1).goal==='Stop test','stop request');
  await click('stop');
  await settled();
  await delay(1450);
  assert.equal(events.length,0);
  console.log('No stale click after moving the target or stopping mid-request.');
  for (const choice of ['deny','allow']) {
    await submit('Type Cedar');
    await ready('!document.getElementById("approval").hidden');
    assert.equal(await run('document.getElementById("payload").textContent'),'Cedar');
    assert.equal(events.length,0);
    await click(choice);
    await ready('document.getElementById("approval").hidden');
    await settled();
  }
  assert.deepEqual(events.filter(e=>e.type==='keydown').map(e=>e.key),['C','e','d','a','r','Enter']);
  assert.ok(events.every(e=>e.trusted && e.id==='query'));
  await submit('Scroll test');
  await settled();
  assert.ok(events.some(e=>e.trusted && e.type==='wheel'));
  console.log('Typing denial, one approved trusted search and tab-scoped wheel input passed.');
  for(const mode of ['blank','popup','separate']) await twoSites(mode);
  await closedPanel();
}

async function closedPanel() {
  events.length=notices.length=0;
  const {targetId}=await browser.send('Target.createTarget',{url:base+'/inputs'});
  await ready('document.getElementById("title")?.textContent==="Input checks"');
  await submit('Keep working');
  await until(()=>requests.at(-1)?.goal==='Keep working','in-flight vision decision');
  await run('chrome.windows.getCurrent().then(w=>chrome.sidePanel.close({windowId:w.id}))',home);
  await until(async()=>!await find(origin+'/panel.html'),'panel closed');
  panel=null;
  await resize('minimized');
  assert.ok(await run('chrome.storage.session.get(null).then(x=>!JSON.stringify(x).includes("data:image"))',home));
  await until(()=>notices.includes('tab-done')||notices.includes('tab-paused'),'vision completion notice',long?65000:22000);
  assert.equal(await windowState(),'minimized');
  assert.equal(events.length,1);
  assert.ok(events[0].trusted && events[0].id==='ordinary');
  assert.ok(!(await run('chrome.debugger.getTargets()',home)).find(t=>t.id===targetId)?.attached);
  await resize('normal');
  await run('document.querySelector("[data-live]").click()',home);
  await until(()=>find(origin+'/panel.html'),'panel reopened');
  panel=await attach((await find(origin+'/panel.html')).targetId);
  await ready('document.getElementById("title")?.textContent==="Input checks"');
  await settled();
  assert.equal(await last(),'Checked');
  console.log('Vision continued with the panel closed, captured the resized viewport, completed once and detached.');
}

async function twoSites(mode) {
  events.length=notices.length=0;
  const entry='http://start.wayfinder.test:'+site.address().port+'/links-'+mode;
  const {targetId}=await browser.send('Target.createTarget',{url:entry});
  await ready('document.getElementById("title")?.textContent==="Source site"');
  await delay(350);
  const goal='Compare the '+mode+' link and this page, then close the new tab.';
  await submit(goal);
  await until(()=>requests.at(-1)?.goal===goal,'image before switching away');
  const other=(await browser.send('Target.createTarget',{url:base+'/other'})).targetId;
  await ready('document.getElementById("title")?.textContent==="Other task"');
  await until(async()=>{
    assert.ok(!notices.includes('tab-review'));
    return notices.some(n=>n==='tab-done'||n==='tab-paused');
  },'background task completion',22000);
  assert.equal(await run('document.getElementById("title").textContent'),'Other task');
  assert.ok((await targets()).some(t=>t.targetId===other));
  await browser.send('Target.activateTarget',{targetId});
  await ready('document.getElementById("title")?.textContent==="Source site"');
  await settled();
  assert.equal(await last(),'Checked');
  assert.equal(events.length,1);
  assert.ok(events[0].trusted && events[0].id==='trail');
  assert.equal((await targets()).some(t=>t.url.includes('/child')),false);
  console.log(mode,'link opened a verified task tab. Both pages seen, requested close honored, unrelated foreground tab preserved.');
}
