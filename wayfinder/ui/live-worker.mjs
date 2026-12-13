// The service worker owns live jobs. A panel is only a view and a control
// surface. Chromium keeps an attached debugger's service worker alive.
import {call} from './client.js';
import {Interrupt} from './tab-driver.mjs';
import {TaskTabs,activeMember,currentMember,member,verifyTab} from './task-tabs.mjs';
import {closeRequest,closeNumbers,useWindowPositions} from './tab-commands.mjs';
import {runLive} from './live-run.mjs';
import {tabOrigin as originOf,matchesVisit} from './sites.mjs';

const panelURL=chrome.runtime.getURL('panel.html');
const prefix='wayfinder-tab-';
const records=new Map(), jobs=new Map(), panels=new Set();
const recordFor=id=>[...records.values()].find(r=>currentMember(r,id));
const jobFor=id=>jobs.get(recordFor(id)?.id);
const newRecord=tab=>({id:crypto.randomUUID(),activeId:tab.id,tabs:[member(tab)],counter:1,messages:[]});

function append(record,kind,text) {
  record.messages.push({kind,text,mode:record.mode});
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
    r.tabs??=[{id:r.id,number:1,origin:r.origin,opened:false,title:''}];
    r.counter??=1;
    const valid=[];
    for (const t of r.tabs) {
      const tab=await chrome.tabs.get(t.id).catch(()=>null);
      if (tab && !tab.incognito && originOf(tab.url)===t.origin) valid.push(t);
    }
    r.tabs=valid;
    if (!valid.length) {
      await chrome.storage.session.remove(key);
      continue;
    }
    r.activeId=activeMember(r).id;
    if (r.running) {
      // No action may be replayed after unexpected worker termination.
      await chrome.debugger.detach({tabId:r.activeId}).catch(()=>{});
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
  const t=activeMember(r);
  return {id:t.id,origin:t.origin,phase,mode:r.session?.mode||r.mode,step:j?.session.step,job:j?.key,background:r.background};
}
function status({id,origin}) {
  const r=recordFor(id), j=jobs.get(r?.id);
  const current=r && currentMember(r,id)?.origin===origin;
  const others=[...records.values()].filter(t=>t!==r && t.tabs.length && (jobs.has(t.id)||t.unread||t.session))
    .sort((a,b)=>Number(jobs.has(b.id))-Number(jobs.has(a.id))).map(summary);
  const result={others};
  if (current) {
    Object.assign(result,summary(r),{tabs:r.tabs,messages:r.messages,paused:!!r.session&&!j,unread:r.unread,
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
  const driver=new TaskTabs(job,message=>interrupt(job,message),()=>{
    if (!job.removed) {save(record);publish();}
  });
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
    jobs.delete(record.id);
    if (!record.tabs.length) {job.removed=true;forget(record.id);}
    if (!job.removed) {
      record.running=false;
      record.unread=!job.stopped;
      await save(record);
      if (!job.stopped) notice(job,record.last==='answer'?'tab-done':'tab-paused');
    }
    publish();
  }
}

// Standalone close commands are resolved entirely in the extension. A
// browser-window tab list, titles and IDs are never sent to the model.
async function closeDirect(request,tab,r,startTab) {
  let choices=r.tabs, current=startTab, last=activeMember(r).number;
  const inWindow=useWindowPositions(request,r.counter>1);
  if (inWindow) {
    const windowTabs=await chrome.tabs.query({windowId:tab.windowId});
    choices=windowTabs.filter(t=>!t.incognito && originOf(t.url)).map(t=>({
      ...member(t,t.index+1),title:t.title||''
    }));
    current=last=tab.index+1;
  }
  const numbers=closeNumbers(request,choices,current,last);
  const targets=choices.filter(t=>numbers.includes(t.number));
  if (!targets.length) throw Error('No unique tab matched. Try “close this tab” or use a tab number.');
  for (const t of targets) {
    const live=await verifyTab(t,tab.windowId);
    if (inWindow && live.index+1!==t.number) throw Error('The tab order changed. Try again.');
  }
  const source=await chrome.tabs.get(tab.id);
  if (!source.active || source.url!==tab.url || source.windowId!==tab.windowId ||
      source.pendingUrl || source.index!==tab.index) throw Error('The current tab changed. Try again.');
  if (jobFor(tab.id) || targets.some(t=>jobFor(t.id))) throw Error('Stop the running task before closing its tab.');
  await chrome.tabs.remove(targets.map(t=>t.id));
  for (const t of targets) removeTab(t.id);
  if (r.tabs.length && records.has(r.id)) {
    append(r,'done','Closed '+(inWindow?'browser ':'')+(targets.length===1?'tab ':'tabs ')+numbers.join(', '));
    save(r);publish();
  }
}
async function start(msg,documentId) {
  const tab=await chrome.tabs.get(msg.id);
  const origin=originOf(tab.url);
  if (!origin || tab.incognito || !tab.active || tab.pendingUrl || tab.windowId!==msg.windowId ||
      tab.url!==msg.url || tab.discarded || tab.frozen) throw Error('Check the active tab and try again.');
  if (jobFor(tab.id)) throw Error('The agent is already working on this tab.');
  const r=recordFor(tab.id) || newRecord(tab);
  if (currentMember(r,tab.id)?.origin!==origin) throw Error('This tab changed. Check it before starting.');
  const goal=msg.prompt?.trim();
  if (msg.resume?!r.session:!goal||goal.length>3200) throw Error('Enter a prompt before starting.');
  const startTab=currentMember(r,tab.id).number;
  const close=!msg.resume && closeRequest(goal);
  if (close?.direct) return closeDirect(close,tab,r,startTab);
  if (!msg.model || !msg.base) throw Error('Connect your local model first.');
  if (records.size>=30 && !records.has(r.id)) {
    const old=[...records.values()].find(t=>!jobs.has(t.id) && !t.session && !t.unread);
    if (old) forget(old.id);
    else throw Error('Review or clear a previous tab conversation first.');
  }
  const mode=msg.resume?(r.session.mode||'text'):(msg.mode==='text'?'text':'vision');
  const session=msg.resume?r.session:{
    goal,mode,step:0,origin,memory:'',startTab,startCounter:r.counter,
    history:r.messages.filter(m=>(m.kind==='user'||m.kind==='answer') && (m.mode||'text')===mode).slice(-4).map(m=>
      (m.kind==='user'?'Previous user prompt: ':'Previous response: ')+m.text.slice(0,450))
  };
  r.mode=mode;
  r.session=session;
  r.activeId=tab.id;
  session.origin=origin;
  r.background=msg.background===true;
  r.running=true;
  r.unread=false;
  if (msg.resume) append(r,'done','Resumed with a fresh page view');
  else append(r,'user',goal);
  const job={key:crypto.randomUUID(),controller:new AbortController(),tab,record:r,session,
    background:r.background,documentId,base:msg.base,model:msg.model,label:'Connecting to this tab'};
  records.set(r.id,r);
  jobs.set(r.id,job);
  save(r);
  publish();
  execute(job);
}
function removeTab(id,reason='The tab closed.') {
  const r=recordFor(id);
  if (!r) return;
  const job=jobs.get(r.id);
  if (job?.closing?.has(id)) return;
  r.tabs=r.tabs.filter(t=>t.id!==id);
  if (!r.tabs.length) {forget(r.id);return;}
  if (r.activeId===id) {
    r.activeId=r.tabs[0].id;
    if (job) interrupt(job,reason);
  }
  save(r);publish();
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
  const r=recordFor(id), job=jobs.get(r?.id);
  if (op==='status') return status(msg);
  if (op==='start') await start(msg,sender.documentId);
  else if (op==='read') {
    if (r && r.unread && currentMember(r,id)?.origin===msg.origin) {
      r.unread=false;
      save(r);
      publish();
    }
  } else if (op==='clear') {
    if (r && !job) forget(r.id);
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
    if (!job.background && !job.switching && job.tab.windowId===info.windowId && job.tab.id!==info.tabId)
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
    const r=recordFor(id);
    const t=currentMember(r,id);
    if (t && t.origin!==originOf(change.url)) {
      const job=jobs.get(r.id);
      if (job && job.tab.id===id && !job.controller.signal.aborted && matchesVisit(job.visit,change.url)) {
        t.origin=job.session.origin=originOf(change.url);
        publish();
        return;
      }
      removeTab(id,'The tab changed outside the planned navigation. I stopped before reading it.');
    }
  });
});
chrome.tabs.onRemoved.addListener(id=>initialized.then(()=>removeTab(id)));
chrome.tabs.onDetached.addListener(id=>initialized.then(()=>removeTab(id,'The tab moved to another window.')));
chrome.tabs.onReplaced.addListener((added,removed)=>initialized.then(()=>removeTab(removed)));
