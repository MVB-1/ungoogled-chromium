// Exercise extension registration order with an old profile, its first
// upgraded launch and a subsequent restart. No personal profile is used.
import {strict as assert} from 'node:assert';
import {join,resolve} from 'node:path';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {boot,origin,flags} from '../../build/Wayfinder/Agent/service.mjs';
import {Pipe} from '../../build/Wayfinder/Agent/reader.mjs';

const root=resolve(import.meta.dirname,'../../build/Wayfinder');
const data=mkdtempSync(resolve(root,'../upgrade-profile-'));
const panel=join(data,'Panel');
mkdirSync(panel);
const {key,name,version,background}=JSON.parse(readFileSync(join(root,'UI','manifest.json')));
const previous=process.argv.includes('--previous')?'1.1.0':'1.0.0';
writeFileSync(join(panel,'manifest.json'),JSON.stringify({
  key,name,manifest_version:3,version:previous,action:{default_title:name},
  permissions:['sidePanel','contextMenus','storage',...(previous==='1.0.0'?['activeTab']:['tabs','debugger'])],
  background:{service_worker:'worker.js'},side_panel:{default_path:previous==='1.0.0'?'index.html?panel':'panel.html'}
}));
writeFileSync(join(panel,'worker.js'),'chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});');
writeFileSync(join(panel,'index.html'),'<title>Previous version</title>');
writeFileSync(join(panel,'panel.html'),'<title>Previous panel</title>');

async function launch(upgraded) {
  const mode=process.argv.includes('--desktop')?'--start-minimized':'--headless';
  const browser=new Pipe(join(root,'Engine','chrome.exe'),[mode,'--disable-background-networking',...flags(data)]);
  try {
    const deadline=Date.now()+15000;
    while (Date.now()<deadline) {
      const {targetInfos}=await browser.send('Target.getTargets');
      const entry=upgraded?background.service_worker:'worker.js';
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
} finally {app.stop();}
