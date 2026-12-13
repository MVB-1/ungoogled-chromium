import {$,all,call,element} from './client.js';
import {icon} from './icons.js';
import {home,tabOrigin} from './sites.mjs';
import {closeRequest} from './tab-commands.mjs';

all('[data-icon]').forEach(n=>n.prepend(icon(n.dataset.icon)));
const win=await chrome.windows.getCurrent();
let preferred=(await chrome.storage.local.get('observationMode')).observationMode==='text'?'text':'vision';
const drafts=new Map();
let current,config,view={},sequence=0,request=0,offline=false,busy=false,errorText='';
let rendered='',otherRows='',tabRows='',port;
const originOf=tab=>tabOrigin(tab?.url);
const canAct=()=>current && !!originOf(current) && !current.incognito && !current.pendingUrl;
const active=()=>!!view.job||busy;
const mode=()=>view.job?(view.mode||'text'):preferred;
const chosenModel=which=>which==='vision' && config?.visionModel?config.visionModel:config?.model;
function connect() {
  port=chrome.runtime.connect({name:'wayfinder-panel'});
  port.onDisconnect.addListener(()=>{port=null;});
}
async function command(op,extra={}) {
  if (!port) connect();
  const response=await chrome.runtime.sendMessage({type:'tab-command',op,
    id:current?.id,origin:originOf(current),job:view.job,...extra});
  if (!response || response.error) throw Error(response?.error||'Agent is restarting. Please retry.');
  return response;
}
function badge(text,tone='') {
  $('state').textContent=text;
  $('state').dataset.tone=tone;
}
function append({kind,text}) {
  const box=element('div',null,kind==='done'?'done':'message '+kind);
  if (kind==='done') {
    const i=element('i');
    i.append(icon('done'));
    box.append(i,element('span',text));
  } else box.textContent=text;
  $('messages').append(box);
}
function displayMessages(messages) {
  const signature=JSON.stringify(messages);
  if (signature===rendered) return;
  rendered=signature;
  $('messages').replaceChildren();
  messages.forEach(append);
  $('intro').hidden=!!messages.length;
  $('feed').scrollTop=messages.length?$('feed').scrollHeight:0;
}
async function returnToTask(id) {
  // Only an explicit click by the user can activate the controlled tab.
  const tab=await chrome.tabs.get(id);
  await chrome.tabs.update(id,{active:true});
  if (tab.windowId!==win.id) await chrome.windows.update(tab.windowId,{focused:true});
}
function displayOthers(others) {
  const signature=JSON.stringify(others);
  if (otherRows===signature) return;
  otherRows=signature;
  $('others').hidden=!others.length;
  $('others').replaceChildren();
  for (const task of others) {
    const row=element('div',null,'other');
    row.dataset.phase=task.phase;
    const label=task.phase+(task.step?' · Step '+task.step:'')+' · Go to tab';
    const button=element('button',task.origin===home?'New tab':new URL(task.origin).host,'return');
    button.prepend(element('b',label));
    button.title=task.origin;
    button.onclick=()=>returnToTask(task.id).catch(()=>refresh());
    row.append(button);
    if (task.job) {
      const stop=element('button','Stop','end');
      stop.onclick=()=>control('stop',{id:task.id,job:task.job});
      row.append(stop);
    }
    $('others').append(row);
  }
}
function displayTabs(tabs) {
  const signature=JSON.stringify([view.id,current?.id,tabs]);
  if (tabRows===signature) return;
  tabRows=signature;
  $('taskTabs').hidden=!tabs.length || (tabs.length===1 && tabs[0].number===1);
  $('taskTabs').replaceChildren();
  for (const tab of tabs) {
    const active=tab.id===view.id;
    const host=tab.origin===home?'New tab':new URL(tab.origin).hostname;
    const button=element('button',tab.number+' · '+host);
    button.title=(active?'Agent tab · ':'')+(tab.title||host)+' · Go to tab '+tab.number;
    button.dataset.agent=active?'yes':'no';
    button.onclick=()=>returnToTask(tab.id).catch(()=>refresh());
    if (tab.id===current?.id) button.setAttribute('aria-current','page');
    $('taskTabs').append(button);
  }
  $('taskTabs').querySelector('[data-agent=yes]')?.scrollIntoView({block:'nearest',inline:'nearest'});
}
function update() {
  const vision=mode()==='vision',model=chosenModel(mode());
  const ready=canAct(), connected=model && !offline, running=active();
  const review=view.review;
  const launch=ready && originOf(current)===home;
  $('domain').textContent=launch?'Wayfinder':ready?new URL(current.url).host:'Current tab';
  $('title').textContent=launch?'New tab':ready?(current.title || new URL(current.url).host):'Protected browser page';
  $('modelLabel').textContent=connected?model:'Local model';
  $('modelButton').title=connected?model+' · Model settings':'Model settings';
  displayOthers(view.others||[]);
  displayTabs(view.tabs||[]);
  displayMessages(view.messages||[]);
  $('introTitle').textContent=launch?'Where should I start?':'How can I help on this page?';
  $('explain').textContent=launch?'Name a website or paste an address in your prompt. I’ll open it in this tab and continue the task.':
    ready?(vision?'I can see this tab, read images and click what’s on screen while you work elsewhere.':
      'I can follow links across sites, scroll and type in this tab while you work elsewhere.'):'Use Ctrl+T to start from a new tab. This panel stays open as you browse.';
  $('suggestions').hidden=!ready || launch;
  $('starters').hidden=!launch;
  $('connect').hidden=!!connected || running || offline;
  $('notice').hidden=!offline&&!errorText;
  $('notice').textContent=errorText||(offline?'Start Wayfinder.exe to connect to the local agent.':'');
  $('prompt').disabled=running || !ready;
  $('prompt').placeholder=running?'Working in this tab…':launch?'Open example.org and…':ready?'Ask me to work in this tab…':'Unavailable on this page';
  $('send').hidden=running;
  $('send').disabled=!ready || (offline && !closeRequest($('prompt').value)?.direct);
  $('pause').hidden=$('stop').hidden=!view.job;
  $('resume').hidden=running || !view.paused || !ready || !connected;
  $('clear').disabled=$('modelButton').disabled=$('settings').disabled=running;
  $('mode').hidden=!ready && !running;
  $('visionMode').setAttribute('aria-pressed',String(vision));
  $('textMode').setAttribute('aria-pressed',String(!vision));
  $('visionMode').disabled=$('textMode').disabled=running;
  if (view.job) $('background').checked=view.background;
  $('background').disabled=running;
  $('privacyText').textContent=running?
    (view.background?'Keep this tab open. You can switch tabs, close the panel or minimize Wayfinder.':'Leaving this tab or closing the panel will pause the task.'):
    vision?'Your local model sees screenshots of the task tab. Typing needs approval.':
      'Your local model sees visible text and controls. Typing needs approval.';
  $('progress').hidden=!running;
  $('count').textContent='Step '+Math.max(view.step||0,1);
  const controlled=view.tabs?.find(t=>t.id===view.id);
  $('step').textContent=(controlled && view.tabs.length>1?'Tab '+controlled.number+' · ':'')+(view.label||'Starting');
  $('approval').hidden=!review;
  if (review && $('approval').dataset.key!==review.key) {
    $('approval').dataset.key=review.key;
    $('actionName').textContent=review.label;
    $('actionOrigin').textContent=review.origin+(review.destination && review.destination!==review.origin?' → '+review.destination:'');
    $('payload').textContent=review.text||'';
    $('payload').hidden=!review.text;
    $('reason').textContent=review.explanation;
    $('controls').scrollTop=0;
    $('allow').onclick=()=>control('decide',{review:review.key,allow:true});
    $('deny').onclick=()=>control('decide',{review:review.key,allow:false});
  }
  if (review) badge('Review','review');
  else if (running) badge('Working','busy');
  else if (view.paused) badge('Paused','review');
  else badge(!ready?'Standby':connected?'Ready':'Set up',ready && connected?'':'review');
}
async function refresh() {
  if (!current) return;
  const seq=++request,tab=current;
  try {
    const next=await command('status');
    if (request!==seq || tab!==current) return;
    const wasRunning=!!view.job;
    if (next.paused && !view.paused) $('background').checked=next.background;
    view=next;
    update();
    if (view.unread && !document.hidden && (await chrome.windows.get(win.id)).focused &&
        tab===current && !view.job) command('read').catch(()=>{});
    if (wasRunning && !view.job && !view.paused && document.hasFocus()) $('prompt').focus();
  } catch (error) {
    if (request===seq) {errorText=error.message;update();}
  }
}
async function syncTab() {
  const seq=++sequence;
  const [tab]=await chrome.tabs.query({active:true,windowId:win.id});
  if (seq!==sequence || !tab) return;
  const changed=tab.id!==current?.id || originOf(tab)!==originOf(current);
  current=tab;
  if (changed) {
    const draft=drafts.get(tab.id);
    const same=draft?.origin===originOf(tab);
    $('prompt').value=same?draft.text:'';
    $('background').checked=same?draft.background:true;
    errorText='';
    view={};
    update();
  }
  await refresh();
}
async function syncConfig() {
  try {config=(await call('connection')).config;offline=false;}
  catch {offline=true;}
  update();
}
function remember() {
  if (current) drafts.set(current.id,{origin:originOf(current),text:$('prompt').value,background:$('background').checked});
}
async function control(op,extra) {
  errorText='';
  try {await command(op,extra);}
  catch(error){errorText=error.message;}
  await refresh();
}
async function start(resume=false) {
  if (active() || !canAct()) return;
  const tab=current;
  const prompt=$('prompt').value.trim();
  const inputMode=resume?(view.mode||'text'):preferred;
  const model=chosenModel(inputMode);
  if ((!model || offline) && (resume || !closeRequest(prompt)?.direct)) return settings();
  if (resume?!view.paused:!prompt) return;
  busy=true;
  errorText='';
  update();
  try {
    await command('start',{windowId:win.id,url:tab.url,background:$('background').checked,prompt,resume,
      base:config?.base,model,mode:inputMode});
    if (!resume) {
      if (tab.id===current?.id) $('prompt').value='';
      const draft=drafts.get(tab.id);
      if (draft) draft.text='';
    }
  } catch (error) {errorText=error.message;}
  finally {busy=false;await refresh();}
}
function settings() {
  if (!active()) chrome.tabs.create({url:chrome.runtime.getURL('index.html#settings')});
}
$('settings').onclick=$('connect').onclick=$('modelButton').onclick=settings;
$('workspace').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('index.html')});
$('clear').onclick=async()=>{
  if (active()) return;
  drafts.delete(current.id);
  $('prompt').value='';
  await control('clear');
  $('prompt').focus();
};
$('pause').onclick=()=>control('pause');
$('stop').onclick=()=>control('stop');
$('resume').onclick=()=>start(true);
$('background').onchange=remember;
function selectMode(value) {
  if (active()) return;
  preferred=value;
  chrome.storage.local.set({observationMode:value});
  update();
}
$('visionMode').onclick=()=>selectMode('vision');
$('textMode').onclick=()=>selectMode('text');
chrome.storage.onChanged.addListener((changes,area)=>{
  if (area!=='local' || !changes.observationMode) return;
  preferred=changes.observationMode.newValue==='text'?'text':'vision';
  update();
});
$('liveForm').onsubmit=e=>{e.preventDefault();start();};
$('prompt').oninput=()=>{remember();if (offline) update();};
$('prompt').onkeydown=e=>{
  if (e.key==='Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    start();
  }
};
document.addEventListener('keydown',e=>{
  if (e.key==='Escape' && view.job) {e.preventDefault();control('stop');}
});
all('[data-example]').forEach(button=>button.onclick=()=>{
  $('prompt').value=button.dataset.example;
  remember();
  $('prompt').focus();
});
chrome.tabs.onActivated.addListener(info=>{if(info.windowId===win.id)syncTab();});
chrome.tabs.onUpdated.addListener((id,change)=>{
  if (current?.id===id && (change.url||change.title||change.status)) syncTab();
});
chrome.tabs.onRemoved.addListener(id=>drafts.delete(id));
chrome.windows.onFocusChanged.addListener(id=>{if (id===win.id)syncTab();});
document.addEventListener('visibilitychange',()=>{if (!document.hidden)syncTab();});
chrome.runtime.onMessage.addListener(msg=>{if(msg.type==='tab-change')refresh();});
connect();
await syncTab();
await syncConfig();
if (canAct()) $('prompt').focus();
setInterval(()=>{if(!document.hidden){syncConfig();refresh();}},5000);
