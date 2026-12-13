// Exercise extension registration order with an old profile, its first
// upgraded launch and a subsequent restart. No personal profile is used.
import {strict as assert} from 'node:assert';
import {join,resolve} from 'node:path';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {boot,origin,flags} from '../../build/Wayfinder/Agent/service.mjs';
import {Pipe} from '../../build/Wayfinder/Agent/reader.mjs';
import {Store} from '../../build/Wayfinder/Agent/store.mjs';

const root=resolve(import.meta.dirname,'../../build/Wayfinder');
const data=mkdtempSync(resolve(root,'../upgrade-profile-'));
const panel=join(data,'Panel');
mkdirSync(panel);
const {key,name,version,background}=JSON.parse(readFileSync(join(root,'UI','manifest.json')));
const latest=process.argv.includes('--from-text');
const previous=latest?'1.2.1':process.argv.includes('--previous')?'1.1.0':'1.0.0';
const oldWorker=latest?'worker-1.2.1.js':'worker.js';
if (latest) {
  const store=new Store(join(data,'tasks.sqlite'));
  store.configure({base:'http://127.0.0.1:1234/v1',model:'saved-model',timeout:180,json:true});
  store.save({id:'prior',state:'complete',goal:'Previously saved task',answer:'Stored result',events:[],sources:[],
    created:Date.now(),updated:Date.now(),steps:2,limit:10});
  store.close();
}
writeFileSync(join(panel,'manifest.json'),JSON.stringify({
  key,name,manifest_version:3,version:previous,action:{default_title:name},
  permissions:['sidePanel','contextMenus','storage',...(previous==='1.0.0'?['activeTab']:['tabs','debugger'])],
  background:{service_worker:oldWorker},side_panel:{default_path:previous==='1.0.0'?'index.html?panel':'panel.html'}
}));
writeFileSync(join(panel,oldWorker),'chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});');
writeFileSync(join(panel,'index.html'),'<title>Previous version</title>');
writeFileSync(join(panel,'panel.html'),'<title>Previous panel</title>');

async function launch(upgraded) {
  const mode=process.argv.includes('--desktop')?'--start-minimized':'--headless';
  const browser=new Pipe(join(root,'Engine','chrome.exe'),[mode,'--disable-background-networking',...flags(data)]);
  try {
    const deadline=Date.now()+15000;
    while (Date.now()<deadline) {
      const {targetInfos}=await browser.send('Target.getTargets');
      const entry=upgraded?background.service_worker:oldWorker;
      const worker=targetInfos.find(t=>t.type==='service_worker' && t.url===origin+'/'+entry);
      const page=targetInfos.find(t=>t.type==='page' && t.url.startsWith(origin+'/index.html'));
      if (!upgraded && worker && page) {await delay(500);return;}
      if (upgraded && worker && page?.title==='Wayfinder' && page.url===origin+'/index.html') {
        const {sessionId}=await browser.send('Target.attachToTarget',{targetId:page.targetId,flatten:true});
        const state=await browser.send('Runtime.evaluate',{expression:
          '(async()=>({version:chrome.runtime.getManifest().version,targets:!!chrome.webNavigation?.onCreatedNavigationTarget,'+
          'panel:(await chrome.sidePanel.getOptions({})).path,pinned:(await chrome.action.getUserSettings()).isOnToolbar}))()',
          awaitPromise:true,returnByValue:true},sessionId);
        assert.deepEqual(state.result.value,{version,targets:true,panel:'panel.html',pinned:true});
        if(latest) {
          const run=async(expression,id=sessionId)=>(await browser.send('Runtime.evaluate',
            {expression,awaitPromise:true,userGesture:true,returnByValue:true},id)).result.value;
          while(Date.now()<deadline && !await run('document.getElementById("modelName")?.textContent==="saved-model"'))
            await delay(80);
          assert.equal(await run('document.getElementById("modelName")?.textContent'),'saved-model');
          await run('document.querySelector("[data-live]").click()');
          let panelSession;
          while(Date.now()<deadline) {
            const target=(await browser.send('Target.getTargets')).targetInfos.find(t=>t.url===origin+'/panel.html');
            if (target && !panelSession) panelSession=(await browser.send('Target.attachToTarget',
              {targetId:target.targetId,flatten:true})).sessionId;
            if (panelSession && await run('document.getElementById("state")?.textContent==="Ready"',panelSession)) break;
            await delay(80);
          }
          assert.ok(panelSession);
          assert.equal(await run('document.getElementById("visionMode").getAttribute("aria-pressed")',panelSession),'true');
          assert.equal(await run('document.getElementById("modelLabel").textContent',panelSession),'saved-model');
        }
        return;
      }
      await delay(150);
    }
    throw Error('The workspace did not load after browser registration.');
  } finally {
    const exited=new Promise(resolve=>browser.process.once('exit',resolve));
    browser.close();
    await exited;
  }
}
await launch(false);
const prefs=join(data,'Browser','Default','Preferences');
const settings=JSON.parse(readFileSync(prefs));
settings.extensions.pinned_extensions=[new URL(origin).hostname];
writeFileSync(prefs,JSON.stringify(settings));
const app=await boot(root,data,()=>{});
try {
  await launch(true);
  console.log('Workspace, agent button, tab tracking and side panel ready on the first '+previous+' to '+version+' upgrade launch.');
  await launch(true);
  console.log('Workspace and side panel ready after restart.');
  if(latest) {
    assert.equal(app.runner.store.tasks.get('prior')?.answer,'Stored result');
    console.log('Vision selected with existing model and previous result intact.');
  }
} finally {app.stop();}
