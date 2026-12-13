import {TabDriver,Interrupt,delay} from './tab-driver.mjs';
import {tabOrigin,home,browseAddress,matchesVisit} from './sites.mjs';
import {closeRequest,closeNumbers,requestsNewTab} from './tab-commands.mjs';

export const member=(tab,number=1,opened=false)=>({
  id:tab.id,number,opened,origin:tabOrigin(tab.url),title:''
});
export const activeMember=r=>r.tabs.find(t=>t.id===r.activeId)||r.tabs[0];
export function currentMember(r,id) {return r?.tabs.find(t=>t.id===id);}

export async function verifyTab(t,windowId) {
  const tab=await chrome.tabs.get(t.id).catch(()=>null);
  if (!tab || tab.windowId!==windowId || tab.incognito || tab.pendingUrl || tabOrigin(tab.url)!==t.origin)
    throw new Interrupt('The tab changed or moved. No action was taken on it.');
  return tab;
}

// There is at most one attached input driver per task. Selecting a different
// member in background mode never selects it in the user's browser window.
export class TaskTabs {
  constructor(job,interrupt,update) {
    this.job=job;
    this.record=job.record;
    this.signal=job.controller.signal;
    this.interrupt=interrupt;
    this.update=update;
    this.excerpts=new Map();
    this.windowId=job.tab.windowId;
    this.request=closeRequest(job.session.goal);
    this.driver=this.makeDriver(job.tab);
  }
  makeDriver(tab) {
    const {job,record}=this;
    const driver=new TabDriver(tab,this.signal,this.interrupt,job.background,(target,arrival)=>{
      job.visit=target;
      if (arrival && !job.removed) {
        const t=currentMember(record,tab.id);
        if (!t) throw new Interrupt('The tab left this task.');
        t.origin=job.session.origin=tabOrigin(arrival);
        t.title='';
        this.excerpts.delete(t.id);
        this.update();
      }
    });
    driver.vision=job.session.mode==='vision';
    return driver;
  }
  open(url) {return this.driver.open(url);}
  current() {return this.driver.current();}
  check() {return this.driver.check();}
  visionTarget(point,click) {return this.driver.visionTarget(point,click);}
  watch() {return this.driver.watch();}
  close() {return this.driver.close();}
  permitted() {
    if (!this.request) return [];
    const {session}=this.job;
    const candidates=requestsNewTab(session.goal) && /^(?:new|newest|newly opened|just opened) tab$/.test(this.request.target)?
      this.record.tabs.filter(t=>t.number>session.startCounter):this.record.tabs;
    return closeNumbers(this.request,candidates,session.startTab,activeMember(this.record).number);
  }
  async snapshot() {
    const view=await this.driver.snapshot();
    const t=currentMember(this.record,this.driver.tabId);
    if (!t || t.origin!==view.origin) throw new Interrupt('The task tab changed.');
    if (!this.driver.vision) t.title=view.title;
    else t.title=(await this.driver.current()).title?.slice(0,160)||'';
    const allowed=this.permitted();
    if (!this.driver.vision) this.excerpts.set(t.id,view.text.slice(0,600));
    view.tabs=this.record.tabs.map(item=>({
      tab:item.number,host:item.origin===home?'New tab':new URL(item.origin).host,
      title:item.title,current:item===t,opened:item.opened,closeOnFinish:allowed.includes(item.number)||undefined,
      previousText:item!==t?this.excerpts.get(item.id):undefined
    }));
    return view;
  }
  async select(t) {
    const tab=await verifyTab(t,this.windowId);
    this.signal.throwIfAborted();
    await this.driver.close();
    this.signal.throwIfAborted();
    if (!this.job.background && !tab.active) await chrome.tabs.update(tab.id,{active:true});
    this.job.tab=tab;
    this.record.activeId=t.id;
    this.job.session.origin=t.origin;
    this.driver=this.makeDriver(tab);
    if (this.job.background && !tab.active) this.driver.loader='background-tab';
    this.update();
    await this.driver.open(tab.url);
  }
  async join(id,expected) {
    const {record}=this;
    if (currentMember(record,id)) throw new Interrupt('The site did not open a new tab.');
    for (let i=0;i<150;i++) {
      await delay(120,this.signal);
      const tab=await chrome.tabs.get(id);
      if (tab.windowId!==this.windowId || tab.incognito) throw new Interrupt('The site opened a separate window.');
      if (!tab.url || tab.url==='about:blank' || tab.pendingUrl) continue;
      if (!matchesVisit(expected,tab.url)) throw new Interrupt('The new tab went to an unexpected destination.');
      if (tab.status==='loading' && i<60) continue;
      const t=member(tab,++record.counter,true);
      record.tabs.push(t);
      await this.select(t);
      return;
    }
    throw new Interrupt('The new tab did not finish loading.');
  }
  async openChild(action) {
    if (this.record.tabs.length>=10) throw new Interrupt('This task already has ten tabs.');
    await this.driver.check(action.id==null?undefined:{id:action.id,locate:true});
    this.signal.throwIfAborted();
    const tab=await chrome.tabs.create({windowId:this.windowId,url:action.navigateTo,active:false});
    await this.join(tab.id,action.navigateTo);
  }
  // Only the user's prompt can schedule a close. Wait for a successful
  // answer, then resolve all targets once, independently of the model.
  async closeRequested() {
    if (!this.request) return;
    const {job,record}=this;
    const numbers=this.permitted();
    if (!numbers.length) return [];
    const targets=record.tabs.filter(t=>numbers.includes(t.number));
    await this.driver.check();
    for (const t of targets) await verifyTab(t,this.windowId);
    this.signal.throwIfAborted();
    job.switching=true;
    job.closing=new Set(targets.map(t=>t.id));
    try {
      if (job.closing.has(this.driver.tabId)) await this.driver.close();
      this.signal.throwIfAborted();
      await chrome.tabs.remove([...job.closing]);
      record.tabs=record.tabs.filter(t=>!job.closing.has(t.id));
      if (record.tabs.length) record.activeId=activeMember(record).id;
      return numbers;
    } finally {job.closing=null;job.switching=false;}
  }
  async perform(action,view) {
    const job=this.job;
    job.switching=true;
    try {
      if (action.action==='switchTab') {
        const t=this.record.tabs.find(t=>t.number===action.tab);
        if (!t) throw new Interrupt('The requested tab is no longer available.');
        await this.driver.check();
        return await this.select(t);
      }
      if (action.newTab && action.navigateTo) return await this.openChild(action);
      if (!['click','press','type'].includes(action.action) || action.navigateTo)
        return await this.driver.perform(action,view);
      // Correlate a script-created child with Chromium's window-open event
      // during this exact input. A user-created tab alone is not a child.
      const created=new Set();
      const d=this.driver;
      const previousWindow=job.background && await chrome.windows.get(this.windowId);
      let prior=(await chrome.tabs.query({windowId:this.windowId,active:true}))[0]?.id;
      const observe=tab=>{if (tab.windowId===this.windowId) created.add(tab.id);};
      // With noopener, openerTabId can identify the foreground tab instead
      // of the page that opened the link. Chromium also reports the actual
      // originating frame for a new navigation target.
      const launched=new Set();
      const navigation=event=>{
        if (event.sourceTabId===d.tabId && event.sourceFrameId===0) launched.add(event.tabId);
      };
      const active=info=>{
        if (info.windowId!==this.windowId) return;
        if (!created.has(info.tabId)) prior=info.tabId;
        else if (info.previousTabId!=null) prior=info.previousTabId;
      };
      chrome.tabs.onCreated.addListener(observe);
      chrome.tabs.onActivated.addListener(active);
      chrome.webNavigation.onCreatedNavigationTarget.addListener(navigation);
      let popup;
      d.onWindowOpen=params=>{
        if (popup || !params.userGesture || !browseAddress(params.url,view.origin))
          this.interrupt('A site opened an unexpected window. Check it before resuming.');
        else {popup=params.url;d.popupPending=true;}
      };
      try {
        await d.perform(action,view);
        // Ctrl-click can create a navigation target without Page.windowOpen.
        // The checked href is only an expectation, never a URL to execute.
        // Still require both the creation event and the originating frame.
        if (!popup && !action.expectedChild) return;
        if (this.record.tabs.length>=10) throw new Interrupt('This task already has ten tabs.');
        for (let i=0;i<15;i++) {
          for (const id of launched) {
            if (!created.has(id)) continue;
            const child=await chrome.tabs.get(id).catch(()=>null);
            if (child && matchesVisit(popup||action.expectedChild,child.pendingUrl||child.url)) {
              // A site's window.open can select the new tab. Return to the
              // user's last selection only if that child still has focus.
              if (job.background && child.active && prior!=null && prior!==child.id) {
                const returnId=prior;
                const previous=await chrome.tabs.get(returnId).catch(()=>null);
                const latest=await chrome.tabs.get(id).catch(()=>null);
                if (previous?.windowId===this.windowId && latest?.active && latest.windowId===this.windowId) {
                  await chrome.tabs.update(returnId,{active:true}).catch(()=>{});
                  // On Windows, a script-created tab can restore a minimized
                  // window. Re-minimize only after an attributed popup, while
                  // our restored tab is still selected in that same window.
                  if (previousWindow.state==='minimized') {
                    await delay(100,this.signal);
                    const win=await chrome.windows.get(this.windowId);
                    const returned=await chrome.tabs.get(returnId).catch(()=>null);
                    this.signal.throwIfAborted();
                    if (win.state!=='minimized' && returned?.active && returned.windowId===this.windowId)
                      await chrome.windows.update(this.windowId,{state:'minimized'});
                  }
                }
              }
              return await this.join(child.id,popup||action.expectedChild);
            }
          }
          await delay(100,this.signal);
        }
        throw new Interrupt('Could not verify which new tab belongs to this site.');
      } finally {
        d.onWindowOpen=null;
        d.popupPending=false;
        chrome.tabs.onCreated.removeListener(observe);
        chrome.tabs.onActivated.removeListener(active);
        chrome.webNavigation.onCreatedNavigationTarget.removeListener(navigation);
      }
    } finally {job.switching=false;}
  }
}
