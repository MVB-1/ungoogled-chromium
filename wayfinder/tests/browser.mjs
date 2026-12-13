// End-to-end test using only a disposable profile, the packaged runtime and a loopback model fixture.
import { resolve,join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { boot,flags,origin } from '../../build/Wayfinder/Agent/service.mjs';
import { Pipe } from '../../build/Wayfinder/Agent/reader.mjs';

const root=resolve(import.meta.dirname,'../../build/Wayfinder');
const data=mkdtempSync(resolve(root,'../test-profile-'));
let failures=0;
const mock=createServer(async (req,res)=>{
  if(req.headers.authorization!=='Bearer test-only'){res.writeHead(401);res.end();return;}
  if(req.url==='/v1/models') return res.end(JSON.stringify({data:[{id:'test-model'}]}));
  if(req.url!=='/v1/chat/completions'){res.writeHead(404);res.end();return;}
  let raw='';
  for await(const c of req) raw+=c;
  const request=JSON.parse(raw);
  const context=JSON.parse(request.messages[1].content);
  let action={action:'finish',answer:'Draft ready. No message was sent.'};
  if (context.task.includes('review') && !context.feedback)
    action={action:'search',query:'example public search'};
  if (context.task.includes('unattended')) await delay(800);
  if (!request.model || request.model!=='test-model') failures++;
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)}}]}));
});
await new Promise(done=>mock.listen(0,'127.0.0.1',done));
const app=await boot(root,data,()=>{});
let browser;
async function waitFor(check,label,timeout=15000) {
  const start=Date.now();
  while(Date.now()-start<timeout) {
    if(await check()) return;
    await delay(150);
  }
  throw new Error('Timed out: '+label);
}
let session;
const cmd=(name,params)=>browser.send(name,params,session);
async function evaluate(expression) {
  const answer=await cmd('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description||answer.exceptionDetails.text);
  return answer.result.value;
}
const ready=(expression,label=expression)=>waitFor(()=>evaluate(expression),label);
async function screenshot(name,width=1440,height=940) {
  await cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await delay(250);
  const {data}=await cmd('Page.captureScreenshot',{format:'png'});
  writeFileSync(resolve(root,'../'+name+'.png'),Buffer.from(data,'base64'));
}
async function attach(id) {
  ({sessionId:session}=await browser.send('Target.attachToTarget',{targetId:id,flatten:true}));
  await cmd('Page.enable');
  await ready('document.readyState==="complete"');
}
async function launch() {
  const options=flags(data,existsSync(join(root,'Engine','wayfinder.native')));
  browser=new Pipe(app.binary,['--headless','--disable-background-networking',...options]);
  let extension;
  await waitFor(async()=>{
    const {targetInfos}=await browser.send('Target.getTargets');
    extension=targetInfos.find(t=>t.type==='service_worker' && t.url.startsWith(origin));
    return !!extension;
  },'packaged side panel registration');
  const targets=await browser.send('Target.getTargets');
  const {targetId}=targets.targetInfos.find(t=>t.type==='page') || {};
  assert.ok(targetId,'The startup command must open the bundled agent workspace.');
  await attach(targetId);
  await ready('document.getElementById("modelStatus")?.innerText !== "Connecting…" && !!document.getElementById("modelStatus")','agent connection');
  assert.equal(await evaluate('document.getElementById("offline").hidden'),true);
  console.log('Extension and loopback bridge ready');
}
async function close() {
  const exited=new Promise(r=>browser.process.once('exit',r));
  browser.close();
  await exited;
}
const click=selector=>evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
const set=(id,value)=>evaluate('document.getElementById('+JSON.stringify(id)+').value='+JSON.stringify(value));
try {
  await launch();
  await screenshot('home');
  await screenshot('side',380,820);
  await screenshot('small',1280,720);
  const {targetId}=await browser.send('Target.createTarget',{url:'chrome://newtab/'});
  const previous=session;
  await attach(targetId);
  await ready('document.title==="Wayfinder" && !!document.getElementById("composer")','new tab page');
  console.log('New tab registered',await evaluate('location.href'));
  await browser.send('Target.closeTarget',{targetId});
  session=previous;
  await click('#demo');
  await ready('document.getElementById("taskStatus").innerText.includes("Completed")','offline demo');
  assert.match(await evaluate('document.getElementById("body").innerText'),/\$24/);
  await screenshot('demo',1280,820);
  await click('.citation');
  await ready('document.getElementById("sourceText").open');
  assert.match(await evaluate('document.getElementById("sourceCopy").textContent'), /Harbor Point/);
  await click('#sourceText [data-close]');
  await click('[data-tab="sources"]');
  await click('.source button');
  await ready('document.getElementById("sourceText").open');
  assert.match(await evaluate('document.getElementById("sourceCopy").textContent'), /Harbor Point/);
  await click('#sourceText [data-close]');
  console.log('Two-source task, result and source reader OK');
  await click('#detailTop [data-new]');
  await click('#model');
  await screenshot('setup',1280,820);
  await set('base','http://127.0.0.1:'+mock.address().port+'/v1');
  await set('key','test-only');
  await click('#detect');
  await ready('document.getElementById("modelId").value==="test-model"','model discovery');
  await click('#settings .primary');
  await ready('!document.getElementById("prefs").open');
  await set('goal','A research task with review');
  await click('#run');
  await ready('!!document.querySelector("#review pre")','review dialog');
  await screenshot('review',1120,830);
  await click('#review .outline');
  await ready('document.getElementById("taskStatus").innerText.includes("Completed")','decline and resume');
  assert.equal(failures,0);
  console.log('Authenticated model, review and declining a query OK');
  await click('#detailTop [data-new]');
  await set('goal','An unattended draft');
  await click('#run');
  await ready('document.getElementById("taskTitle").textContent==="An unattended draft"');
  await close();
  await waitFor(()=>[...app.runner.store.tasks.values()].some(t=>t.goal.includes('unattended') && t.state==='complete'),'unattended task after close');
  await launch();
  await ready('document.querySelectorAll("#list button").length===3','persistent task list');
  await click('#list button');
  await ready('document.getElementById("body").innerText.includes("Draft ready")','recovered result');
  console.log('Browser closed, runner finished the draft, reopened and recovered result');
} catch(error) {
  console.error(error);
  if (browser && !browser.closed) {
    console.log((await browser.send('Target.getTargets')).targetInfos.map(({type,url,title})=>({type,url,title})));
    if(session) {
      console.log(await evaluate('document.body?.innerText.slice(0,1200)').catch(()=>{}));
      await screenshot('error').catch(()=>{});
    }
  }
  process.exitCode=1;
} finally {
  if(browser && !browser.closed) await close();
  app.stop();
  mock.close();
  mock.closeAllConnections();
}
