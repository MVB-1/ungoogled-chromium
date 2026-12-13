import {tabView} from './tab-view.mjs';
import {renderFrame,sceneKey,stableTarget,alignButton} from './vision-frame.mjs';
import {usable,homeTab,home,matchesVisit,browseAddress} from './sites.mjs';

const codes={Tab:9,Enter:13,Escape:27,PageUp:33,PageDown:34,End:35,Home:36,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40};
const messages={
  manual:'You took over the page. I stopped sending input.',
  hidden:'The chosen tab is no longer visible.',
  focus:'Keyboard focus changed. No further text was sent.',
  stale:'The page or control changed. Check it before continuing.',
  loading:'The page is still loading. Try again in a moment.'
};
export class Interrupt extends Error {}
// Can only be raised before sending input. A fresh observation is safe.
export class FrameChanged extends Interrupt {}
export function delay(ms,signal) {
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const abort=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});
  });
}
// A page script may block its renderer. Stop must still release this tab.
function bounded(command,signal) {
  return new Promise((resolve,reject)=>{
    const cancel=()=>finish(reject,signal.reason);
    const timer=setTimeout(()=>finish(reject,new Interrupt('This page stopped responding. Check it before resuming.')),12000);
    function finish(done,value) {
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
      done(value);
    }
    signal.addEventListener('abort',cancel,{once:true});
    command.then(value=>finish(resolve,value),error=>finish(reject,error));
    if (signal.aborted) cancel();
  });
}

export class TabDriver {
  constructor(tab,signal,onInterrupt,background=false,onVisit=()=>{}) {
    this.tabId=tab.id;
    this.windowId=tab.windowId;
    this.debuggee={tabId:tab.id};
    this.signal=signal;
    this.onInterrupt=onInterrupt;
    this.background=background;
    this.onVisit=onVisit;
    this.startPage=homeTab(tab.url)?tab.url:null;
    this.name='wayfinder-'+crypto.randomUUID();
    this.detach=source=>{
      if (source.tabId===this.tabId && this.attached) {
        this.attached=false;
        onInterrupt('Tab control ended in Chromium.');
      }
    };
    this.event=(source,method,params)=>{
      if (source.tabId!==this.tabId || !this.attached) return;
      // A button can navigate with location.assign instead of a link.
      // Bind the first destination requested by the page's top frame to
      // this actual input. A tab URL change on its own grants no access.
      const input=this.activation;
      if (method==='Page.frameRequestedNavigation' && input && !input.target &&
          params.frameId===this.frame && params.disposition==='currentTab' &&
          ['scriptInitiated','anchorClick'].includes(params.reason) &&
          performance.now()<=input.expires && browseAddress(params.url,input.origin) &&
          new URL(params.url).origin!==input.origin) {
        input.target=params.url;
        this.onVisit(input.target);
      }
      if (method==='Page.javascriptDialogOpening') onInterrupt('The page opened a dialog. Handle it directly before resuming.');
      if (method==='Page.windowOpen') {
        if (this.onWindowOpen) this.onWindowOpen(params);
        else onInterrupt('The site opened a window outside the planned input. I stopped.');
      }
    };
  }
  async current() {
    this.signal.throwIfAborted();
    const tab=await chrome.tabs.get(this.tabId);
    if (tab.windowId!==this.windowId || tab.discarded || tab.frozen)
      throw new Interrupt('The task tab moved or was suspended. Check the page before resuming.');
    if (!this.background) {
      const win=await chrome.windows.get(this.windowId);
      if (!tab.active || !win.focused || win.state==='minimized')
        throw new Interrupt('You switched tabs or windows. Input has stopped.');
    }
    if ((!usable(tab.url) && tab.url!==this.startPage) || tab.incognito) throw new Interrupt('Choose a regular web page or a new tab.');
    this.signal.throwIfAborted();
    return tab;
  }
  async open(expectedURL) {
    const tab=await this.current();
    if (tab.url!==expectedURL) throw new Interrupt('The tab changed before the task began.');
    if (this.startPage) {this.url=tab.url;return;}
    // This API is scoped to one tab. There is no debugging port on the visible browser.
    chrome.debugger.onDetach.addListener(this.detach);
    chrome.debugger.onEvent.addListener(this.event);
    try { await chrome.debugger.attach(this.debuggee,'1.3'); }
    catch {throw new Interrupt('Chromium could not attach to this page. Close DevTools or choose a regular website.');}
    this.attached=true;
    this.signal.throwIfAborted();
    await this.send('Page.enable');
    // Opening the debugger and the panel can animate both edges of the
    // tab. Let that settle before sending the first frame to a slow model.
    if (this.vision) await delay(400,this.signal);
    const actual=await this.current();
    if (actual.url!==expectedURL) throw new Interrupt('The page navigated before the task began.');
  }
  async send(method,params={}) {
    this.signal.throwIfAborted();
    if (!this.attached) throw new Interrupt('This tab is no longer connected.');
    try { return await bounded(chrome.debugger.sendCommand(this.debuggee,method,params),this.signal); }
    catch (error) {
      this.signal.throwIfAborted();
      if (error instanceof Interrupt) throw error;
      throw new Interrupt('The page changed or disconnected. Check the current tab before continuing.');
    }
  }
  async lens(kind,options={}) {
    const result=await this.send('Runtime.callFunctionOn',{
      executionContextId:this.world, functionDeclaration:tabView.toString(),
      arguments:[{value:{kind,generation:this.generation,background:this.background,...options}}],returnByValue:true
    });
    const value=result.result?.value;
    if (result.exceptionDetails || !value)
      throw new Interrupt('The tab could not be inspected. Reload it or choose a regular web page.');
    if (value.status!=='ok') throw new Interrupt(messages[value.status]||messages.stale);
    return value;
  }
  async snapshot() {
    let tab=await this.current();
    // Never attach to a privileged page or read the workspace, its draft,
    // saved prompts or settings. It is only a launch surface.
    if (this.startPage) {
      await this.check();
      return {origin:home,title:'New tab',text:'',controls:[],focused:null,scroll:{above:false,below:false}};
    }
    for (let i=0; (tab.status==='loading'||tab.pendingUrl) && i<40;i++) {
      await delay(200,this.signal);
      tab=await this.current();
    }
    if (tab.pendingUrl) throw new Interrupt('Navigation has not finished yet.');
    const {frameTree}=await this.send('Page.getFrameTree');
    if (!usable(frameTree.frame.url) || new URL(frameTree.frame.url).origin!==new URL(tab.url).origin)
      throw new Interrupt('The current page is unavailable for tab control.');
    // A hidden document may stop drawing frames. Keep the task renderer
    // active for background screenshots without selecting or raising it.
    if (this.background && (this.vision || (this.loader && (this.emulated || this.loader!==frameTree.frame.loaderId)))) {
      const win=await chrome.windows.get(this.windowId);
      const enabled=this.vision || !tab.active || !win.focused || win.state==='minimized';
      if (enabled!==!!this.emulated) {
        await this.send('Emulation.setFocusEmulationEnabled',{enabled});
        this.emulated=enabled;
      }
    }
    this.world=(await this.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:this.name})).executionContextId;
    this.loader=frameTree.frame.loaderId;
    this.frame=frameTree.frame.id;
    this.generation=crypto.randomUUID();
    this.url=tab.url;
    if (this.vision) {
      this.visual=null;
      this.visual=await this.capture(await this.lens('visionStart'),true);
      const {layout}=this.visual;
      await this.check();
      return {origin:new URL(tab.url).origin,width:layout.width,height:layout.height,
        screenWidth:this.visual.width,screenHeight:this.visual.height,image:this.visual.image,
        scene:sceneKey(this.visual),controls:[],scroll:{}};
    }
    const view=await this.lens('snapshot');
    if (view.origin!==new URL(this.url).origin) throw new Interrupt(messages.stale);
    await this.check();
    return view;
  }
  async capture(layout,forModel) {
    // Page.captureScreenshot is scoped to this debugger target. Never use
    // captureVisibleTab, a desktop screenshot, or a fallback to page text.
    for (let attempt=0;attempt<3;attempt++) {
      const {data}=await this.send('Page.captureScreenshot',{
        format:'jpeg',quality:94,fromSurface:true,captureBeyondViewport:false
      });
      const after=await this.lens('visionLayout');
      if (JSON.stringify(layout)===JSON.stringify(after) && after.width>0 && after.height>0) {
        const frame=await renderFrame(data,after,forModel);
        this.signal.throwIfAborted();
        return frame;
      }
      layout=after;
      await delay(120,this.signal);
    }
    throw new Interrupt('The viewport is still moving. Resume after it settles.');
  }
  async visionTarget(point,click) {
    if (!this.visual) throw new Interrupt('A new screenshot is needed.');
    await this.check();
    const layout=await this.lens('visionLayout');
    if (JSON.stringify(layout)!==JSON.stringify(this.visual.layout))
      throw new FrameChanged('The viewport changed before the action. No input was sent.');
    if (point && click) point=alignButton(this.visual,point);
    return this.lens('visionTarget',{point});
  }
  async check(options) {
    const tab=await this.current();
    if (tab.url!==this.url || tab.pendingUrl) throw new Interrupt(messages.stale);
    if (this.startPage) {
      if (options) throw new Interrupt(messages.stale);
      return;
    }
    const point=await this.lens(options?'guard':'watch',options);
    this.signal.throwIfAborted();
    return point;
  }
  // Watch without forwarding keystrokes to the model, including during long requests.
  watch() {
    let stopped=false;
    const check=async()=>{
      try { await this.check(); }
      catch (error) { if (!stopped && !this.signal.aborted) this.onInterrupt(error.message); }
      if (!stopped && !this.signal.aborted) timer=setTimeout(check,350);
    };
    let timer=setTimeout(check,350);
    return ()=>{stopped=true;clearTimeout(timer);};
  }
  armNavigation() {
    this.activation={origin:new URL(this.url).origin,expires:performance.now()+600};
  }
  async point(id,click,track=false,newTab=false) {
    const {x,y}=await this.check({id,locate:true});
    if (this.vision) {
      const fresh=await this.capture(await this.lens('visionLayout'),false);
      if (!stableTarget(this.visual,fresh,{x,y}))
        throw new FrameChanged('The picture changed before the click. No input was sent.');
      await this.check({id});
    }
    await this.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
    if (!click) return;
    await delay(90,this.signal);
    await this.check({id,event:'pointerdown'});
    const mouse={x,y,button:'left',clickCount:1,modifiers:newTab?2:0};
    if (track) this.armNavigation();
    await this.send('Input.dispatchMouseEvent',{...mouse,type:'mousePressed',buttons:1});
    await this.send('Input.dispatchMouseEvent',{...mouse,type:'mouseReleased',buttons:0});
    await delay(100,this.signal);
    // A newly selected popup can hide the source page. Its creation is
    // checked against the initiating tab and URL before the task proceeds.
    if (this.popupPending) return;
    const tab=await this.current();
    if (tab.url!==this.url || tab.pendingUrl) return;
    const {frameTree}=await this.send('Page.getFrameTree');
    if (frameTree.frame.loaderId!==this.loader) return;
    const receipt=await this.lens('receipt');
    if (!receipt.clicked) throw new Interrupt(receipt.down?
      'The page received a press but no confirmed click. Check the result before resuming.':
      'The browser did not deliver this click. Check the page before resuming.');
  }
  async key(id,key,typed,track=false,newTab=false) {
    await this.check({id,focus:true,event:'keydown',key,typed});
    const code=codes[key];
    const info={key,code:key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code,modifiers:newTab?2:0};
    if (track) this.armNavigation();
    await this.send('Input.dispatchKeyEvent',{...info,type:key==='Enter'?'keyDown':'rawKeyDown',
      ...(key==='Enter'?{text:'\r',unmodifiedText:'\r'}:{})});
    await this.send('Input.dispatchKeyEvent',{...info,type:'keyUp'});
  }
  async type(action) {
    const {id,text,submit}=action;
    await this.point(id,true);
    await delay(100,this.signal);
    // Short queries use individual key events. Insert long text or IME input
    // in one operation, without saving anything to the user's clipboard.
    if (/^[a-zA-Z0-9 ]{1,48}$/.test(text)) {
      let typed='';
      for (const ch of text) {
        await this.check({id,focus:true,event:'keydown',key:ch,typed});
        const code=ch===' '?'Space':/[0-9]/.test(ch)?'Digit'+ch:'Key'+ch.toUpperCase();
        const info={key:ch,code,windowsVirtualKeyCode:ch.toUpperCase().charCodeAt(0)};
        await this.send('Input.dispatchKeyEvent',{type:'keyDown',...info,text:ch,unmodifiedText:ch});
        await this.send('Input.dispatchKeyEvent',{type:'keyUp',...info});
        typed+=ch;
      }
    } else {
      await this.check({id,focus:true,typed:''});
      await this.send('Input.insertText',{text});
    }
    if (submit) {
      await delay(150,this.signal);
      await this.key(id,'Enter',text);
    }
  }
  async visit(action) {
    const url=action.navigateTo;
    await this.check(action.id==null?undefined:{id:action.id,locate:true});
    if (url===this.url) throw new Interrupt('This tab is already on the requested page.');
    this.signal.throwIfAborted();
    this.onVisit(url);
    try {
      // Never select or bring a background tab to the front.
      await chrome.tabs.update(this.tabId,{url});
      await this.arrive(url);
    } finally {
      this.onVisit(null);
    }
  }
  async arrive(url) {
    for (let i=0;i<150;i++) {
      await delay(150,this.signal);
      const tab=await this.current();
      if (tab.pendingUrl || tab.url===this.url) continue;
      if (!matchesVisit(url,tab.url)) throw new Interrupt('The destination changed unexpectedly. Check this tab.');
      if (tab.status==='loading' && i<50) continue;
      if (this.startPage) {
        this.startPage=null;
        this.loader='new-tab';
        await this.open(tab.url);
      }
      this.onVisit(null,tab.url);
      return;
    }
    throw new Interrupt('The site did not finish opening. Resume after it loads.');
  }
  async perform(action,view) {
    if (action.navigateTo) return this.visit(action);
    if (action.action==='click' || (action.action==='press' && action.key==='Enter')) {
      try {
        if (action.action==='click') await this.point(action.id,true,true,action.separateLink);
        else await this.key(action.id,action.key,undefined,true,action.separateLink);
        if (!this.popupPending) await delay(540,this.signal);
        if (this.activation?.target) await this.arrive(this.activation.target);
      } finally {
        if (this.activation?.target) this.onVisit(null);
        this.activation=null;
      }
      return;
    }
    if (action.action==='hover') await this.point(action.id,false);
    else if (action.action==='type') await this.type(action);
    else if (action.action==='press') await this.key(action.id,action.key);
    else if (action.action==='scroll') {
      const {x,y}=await this.check({event:'wheel'});
      const deltaY=Math.round(.76*view.height)*(action.direction==='down'?1:-1);
      await this.send('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY});
    } else if (action.action==='wait') await delay(action.seconds*1000,this.signal);
    else throw new Interrupt('No input is available for this action.');
    if (!this.popupPending) await delay(540,this.signal);
  }
  async close() {
    this.visual=null;
    chrome.debugger.onDetach.removeListener(this.detach);
    chrome.debugger.onEvent.removeListener(this.event);
    if (this.attached) {
      if (this.emulated)
        chrome.debugger.sendCommand(this.debuggee,'Emulation.setFocusEmulationEnabled',{enabled:false}).catch(()=>{});
      if (this.world) {
        const cleanup=chrome.debugger.sendCommand(this.debuggee,'Runtime.callFunctionOn',{
          executionContextId:this.world,functionDeclaration:tabView.toString(),
          arguments:[{value:{kind:'dispose'}}],returnByValue:true
        }).catch(()=>{});
        await Promise.race([cleanup,new Promise(resolve=>setTimeout(resolve,500))]);
      }
      this.attached=false;
      await chrome.debugger.detach(this.debuggee).catch(()=>{});
    }
  }
}
