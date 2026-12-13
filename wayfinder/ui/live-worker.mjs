// The service worker owns live jobs. A panel is only a view and a control
// surface. Chromium keeps an attached debugger's service worker alive.
import {call} from './client.js';
import {TabDriver,Interrupt} from './tab-driver.mjs';
import {runLive} from './live-run.mjs';
import {usable} from './live-policy.mjs';

const panelURL=chrome.runtime.getURL('panel.html');
const prefix='wayfinder-tab-';
const records=new Map(), jobs=new Map(), panels=new Set();
const originOf=url=>usable(url)?new URL(url).origin:null;

function append(record,kind,text) {
  record.messages.push({kind,text});
  let size=0;
  for (let i=record.messages.length-1;i>=0;i--) {
    size+=record.messages[i].text.length;
    if (size>48000 || record.messages.length-i>100) {
      record.messages=record.messages.slice(i+1);
      break;
    }
  }
}
function save(record) {
  // Browser-session storage survives a sleeping worker, but is cleared on
  // browser exit. Never persist a page snapshot or a pending authorization.
  return chrome.storage.session.set({[prefix+record.id]:record}).catch(()=>{});
}
function publish() {
  const review=[...jobs.values()].some(j=>j.review) ||
    [...records.values()].some(r=>r.unread && r.last!=='answer');
  const unread=[...records.values()].some(r=>r.unread);
  const text=review?'!':jobs.size?String(jobs.size):unread?'✓':'';
  chrome.action.setBadgeBackgroundColor({color:review?'#a95a1d':'#135b53'}).catch(()=>{});
  chrome.action.setBadgeText({text}).catch(()=>{});
  chrome.runtime.sendMessage({type:'tab-change',badge:text}).catch(()=>{});
}
const initialized=(async()=>{
  const saved=await chrome.storage.session.get(null);
  for (const [key,r] of Object.entries(saved)) {
    if (!key.startsWith(prefix)) continue;
    const tab=await chrome.tabs.get(r.id).catch(()=>null);
    if (!tab || originOf(tab.url)!==r.origin) {
      await chrome.storage.session.remove(key);
      continue;
    }
    if (r.running) {
      // No action may be replayed after unexpected worker termination.
      await chrome.debugger.detach({tabId:r.id}).catch(()=>{});
      r.running=false;
      r.unread=true;
      append(r,'error','The agent restarted. Check the page and resume when ready.');
      await save(r);
    }
    records.set(r.id,r);
  }
  publish();
})();

function summary(r) {
  const j=jobs.get(r.id);
  const phase=j?.review?'Review':j?'Working':r.session?'Paused':r.last==='answer'?'Complete':'Check tab';
  return {id:r.id,origin:r.origin,phase,step:j?.session.step,job:j?.key,background:r.background};
}
function status({id,origin}) {
  const r=records.get(id), j=jobs.get(id);
  const current=r && r.origin===origin;
  const others=[...records.values()].filter(t=>t.id!==id && (jobs.has(t.id)||t.unread||t.session))
    .sort((a,b)=>Number(jobs.has(b.id))-Number(jobs.has(a.id))).map(summary);
  const result={others};
  if (current) {
    Object.assign(result,summary(r),{messages:r.messages,paused:!!r.session&&!j,unread:r.unread,
      label:j?.label,review:j?.review});
  }
  return result;
}

function interrupt(job,reason,stop=false) {
  if (!job || job.controller.signal.aborted) return;
  job.stopped=stop;
  job.controller.abort(new Interrupt(reason));
}
async function notice(job,kind) {
  if (!job.background || job.removed) return;
  if (panels.has(job.documentId)) {
    const tab=await chrome.tabs.get(job.tab.id).catch(()=>null);
    const win=await chrome.windows.get(job.tab.windowId).catch(()=>null);
    if (tab?.active && win?.focused && win.state!=='minimized') return;
  }
  call('tabNotice',{kind}).catch(()=>{});
}
function ask(job,action,origin,signal) {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    function decide(answer) {
      signal.removeEventListener('abort',cancel);
      job.decide=null;
      job.review=null;
      publish();
      if (signal.aborted) reject(signal.reason);
      else resolve(answer);
    }
    const cancel=()=>decide(false);
    signal.addEventListener('abort',cancel,{once:true});
    job.decide=decide;
    job.review={key:crypto.randomUUID(),origin,label:action.label,text:action.text,
      explanation:action.explanation,destination:action.destination};
    publish();
    notice(job,'tab-review');
  });
}
async function execute(job) {
  const {tab,record,session,controller,background,base,model}=job;
  const {signal}=controller;
  const driver=new TabDriver(tab,signal,message=>interrupt(job,message),background);
  const timeout=background?86400000:1800000;
  const timer=setTimeout(()=>interrupt(job,'Time limit reached. Check the page before resuming.'),timeout);
  function progress(kind,label) {
    if (signal.aborted) return;
    job.label=label;
    if (kind==='done') {
      append(record,'done',label);
      save(record);
    }
    publish();
  }
  try {
    const result=await runLive({driver,tab,stepLimit:background?120:40,session,base,model,
      signal,progress,review:(...args)=>ask(job,...args),
      propose:async(input,abort)=>(await call('live',{input},abort)).action});
    signal.throwIfAborted();
    record.last=result.kind;
    record.session=null;
    append(record,result.kind,result.message);
  } catch (error) {
    const reason=signal.aborted?signal.reason:error;
    if (job.stopped) record.session=null;
    else {
      session.history=session.history.slice(-11);
      session.history.push('Interrupted. Inspect the current state and do not repeat completed input.');
    }
    record.last=job.stopped?'done':'error';
    append(record,record.last,reason?.message||'Tab control stopped.');
  } finally {
    clearTimeout(timer);
    await driver.close().catch(()=>{});
    jobs.delete(tab.id);
    if (!job.removed) {
      record.running=false;
      record.unread=!job.stopped;
      await save(record);
      if (!job.stopped) notice(job,record.last==='answer'?'tab-done':'tab-paused');
    }
    publish();
  }
}

async function start(msg,documentId) {
  const tab=await chrome.tabs.get(msg.id);
  const origin=originOf(tab.url);
  if (!origin || tab.incognito || !tab.active || tab.pendingUrl || tab.windowId!==msg.windowId ||
      tab.url!==msg.url || tab.discarded || tab.frozen) throw Error('Check the active tab and try again.');
  if (!msg.model || !msg.base) throw Error('Connect your local model first.');
  if (jobs.has(tab.id)) throw Error('The agent is already working on this tab.');
  let r=records.get(tab.id);
  if (!r || r.origin!==origin) r={id:tab.id,origin,messages:[]};
  const goal=msg.prompt?.trim();
  if (msg.resume?!r.session:!goal||goal.length>3200) throw Error('Enter a prompt before starting.');
  if (records.size>=30 && !records.has(r.id)) {
    const old=[...records.values()].find(t=>!jobs.has(t.id) && !t.session && !t.unread);
    if (old) forget(old.id);
    else throw Error('Review or clear a previous tab conversation first.');
  }
  const session=msg.resume?r.session:{
    goal,step:0,origin,memory:'',
    history:r.messages.filter(m=>m.kind==='user'||m.kind==='answer').slice(-4).map(m=>
      (m.kind==='user'?'Previous user prompt: ':'Previous response: ')+m.text.slice(0,450))
  };
  r.session=session;
  r.background=msg.background===true;
  r.running=true;
  r.unread=false;
  if (msg.resume) append(r,'done','Resumed with a fresh page view');
  else append(r,'user',goal);
  const job={key:crypto.randomUUID(),controller:new AbortController(),tab,record:r,session,
    background:r.background,documentId,base:msg.base,model:msg.model,label:'Connecting to this tab'};
  records.set(tab.id,r);
  jobs.set(tab.id,job);
  save(r);
  publish();
  execute(job);
}
function forget(id) {
  const job=jobs.get(id);
  if (job) {
    job.removed=true;
    interrupt(job,'Tab closed or site changed.',true);
  }
  if (records.delete(id)) {
    chrome.storage.session.remove(prefix+id).catch(()=>{});
    publish();
  }
}
async function command(msg,sender) {
  await initialized;
  const {id,op}=msg;
  if (!Number.isInteger(id)) throw Error('Missing tab.');
  const r=records.get(id), job=jobs.get(id);
  if (op==='status') return status(msg);
  if (op==='start') await start(msg,sender.documentId);
  else if (op==='read') {
    if (r && r.unread && r.origin===msg.origin) {
      r.unread=false;
      save(r);
      publish();
    }
  } else if (op==='clear') {
    if (!job) forget(id);
  } else {
    if (!job || msg.job!==job.key) throw Error('This task has already ended.');
    if (op==='pause') interrupt(job,'Paused. Resume when you are ready.');
    else if (op==='stop') interrupt(job,'Stopped by you.',true);
    else if (op==='decide') {
      if (!job.review || msg.review!==job.review.key) throw Error('This review is no longer current.');
      job.decide(msg.allow===true);
    } else throw Error('Unknown panel command.');
  }
  return {};
}

chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  if (sender.id!==chrome.runtime.id || sender.url!==panelURL || msg?.type!=='tab-command') return;
  command(msg,sender).then(respond,error=>respond({error:error.message}));
  return true;
});
chrome.runtime.onConnect.addListener(port=>{
  if (port.name!=='wayfinder-panel' || port.sender?.url!==panelURL) return;
  const id=port.sender.documentId;
  panels.add(id);
  port.onDisconnect.addListener(()=>{
    panels.delete(id);
    for (const job of jobs.values()) {
      if (!job.background && job.documentId===id) interrupt(job,'Panel closed. Resume when ready.');
    }
  });
});
chrome.tabs.onActivated.addListener(info=>{
  for (const job of jobs.values()) {
    if (!job.background && job.tab.windowId===info.windowId && job.tab.id!==info.tabId)
      interrupt(job,'You switched tabs. Return here to resume.');
  }
});
chrome.windows.onFocusChanged.addListener(id=>{
  for (const job of jobs.values()) {
    if (!job.background && job.tab.windowId!==id) interrupt(job,'You switched windows. Resume here when ready.');
  }
});
chrome.tabs.onUpdated.addListener((id,change)=>{
  if (!change.url) return;
  initialized.then(()=>{
    const r=records.get(id);
    if (r && r.origin!==originOf(change.url)) {
      const job=jobs.get(id);
      if (job) notice(job,'tab-paused');
      forget(id);
      // Show a reason without carrying prompts, answers or instructions
      // across a site boundary.
      const origin=originOf(change.url);
      if (job && origin) {
        const next={id,origin,messages:[],running:false,last:'handoff',unread:true};
        append(next,'handoff','You reached another site. I stopped before reading this page. Send a new prompt to work here.');
        records.set(id,next);
        save(next);
        publish();
      }
    }
  });
});
chrome.tabs.onRemoved.addListener(id=>initialized.then(()=>forget(id)));
chrome.tabs.onDetached.addListener(id=>interrupt(jobs.get(id),'The tab moved. Resume in its new window.'));
chrome.tabs.onReplaced.addListener((added,removed)=>initialized.then(()=>forget(removed)));
