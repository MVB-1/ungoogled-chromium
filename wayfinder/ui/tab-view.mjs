// This single, fixed function runs only in an isolated world of the chosen
// top frame. Its arguments are data. The model never supplies executable code.
export function tabView(request) {
  const compact=(value,n=120)=>String(value||'').replace(/\s+/g,' ').trim().slice(0,n);
  const redact=s=>s.replace(/\b(?:sk-[a-z0-9_-]{15,}|gh[pousr]_[a-z0-9_]{16,}|bearer\s+\S+|(?:\d[ -]?){13,19})\b/gi,'[hidden]');
  const selector='a[href],button,summary,input,textarea,select,[onclick]:not(a[href] *,button *,label *,[role="button"] *),[contenteditable="true"],[contenteditable=""],[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="switch"],[role="combobox"],[role="searchbox"],[role="textbox"],[aria-expanded],[tabindex]:not([tabindex="-1"])';
  const secret=/(?:password|phone|telephone|e-mail|email|secret|address|credit.?card|card.?number|cardholder|expir|cvv|cvc|iban|routing.?number|ssn|passport|access.?token|api.?key|private.?key|authenticat|payment|security.?code|one.?time|passcode|verification.?code|2fa|otp|captcha|cc-|username|date.?of.?birth|birthdate|\bpin\b)/i;
  const state=globalThis.wayfinderSession;
  const stale={status:'stale'};
  const hidden={status:'hidden'};
  if (request.kind==='dispose') {
    state?.abort.abort();
    delete globalThis.wayfinderSession;
    return {status:'ok'};
  }
  if (!/^https?:$/.test(location.protocol) || (!request.background && document.visibilityState!=='visible')) return hidden;
  if (state?.manual) return {status:'manual'};
  if (!['snapshot','visionStart'].includes(request.kind) && (!state || request.generation!==state.generation || location.href!==state.href))
    return stale;
  function focus() {
    let node=document.activeElement;
    while (node?.shadowRoot?.activeElement) node=node.shadowRoot.activeElement;
    return node;
  }
  function hit(x,y) {
    let target=document.elementFromPoint(x,y);
    while (target?.shadowRoot) {
      const next=target.shadowRoot.elementFromPoint(x,y);
      if (!next || next===target) break;
      target=next;
    }
    return target;
  }
  const privateText='textarea,select,[contenteditable],[role=textbox],[role=searchbox],input,option';
  function labelText(node) {
    if (!node || node.isContentEditable || node.matches(privateText) || node.querySelector(privateText)) return '';
    return node.innerText||'';
  }
  function describe(node,point) {
    if (!node.isConnected || node.matches(':disabled,[aria-disabled="true"]') ||
        node.closest('template,[inert],[hidden],[aria-hidden="true"]')) return;
    if (!node.checkVisibility({opacityProperty:true,visibilityProperty:true})) return;
    const rect=node.getBoundingClientRect();
    const l=Math.max(rect.left,0), t=Math.max(rect.top,0);
    const r=Math.min(rect.right,innerWidth), b=Math.min(rect.bottom,innerHeight);
    if (r-l<4 || b-t<4) return;
    const x=point?.x??Math.floor((l+r)/2),y=point?.y??Math.floor((t+b)/2);
    const top=hit(x,y);
    if (!top || !node.contains(top) || (top!==node && top.closest(selector)!==node)) return;
    const tag=node.localName;
    const type=(node.getAttribute('type')||'').toLowerCase();
    const editable=(tag==='input' && ['','text','search','url','tel','email'].includes(type)) ||
      tag==='textarea' || node.isContentEditable;
    const role=compact(node.getAttribute('role') || (tag==='a'?'link':editable?'textbox':tag==='input'?type:
      node.hasAttribute('onclick')?'button':tag),36);
    const attr=node.getAttribute.bind(node);
    const named=(attr('aria-labelledby')||'').split(/\s+/).slice(0,4)
      .map(id=>labelText(node.getRootNode().getElementById?.(id))).join(' ').trim();
    // A native input button's value attribute is its printed caption.
    // Never use the value of an editable input as a label.
    const caption=tag==='input' && ['button','submit','reset'].includes(type)?attr('value'):'';
    const label=attr('aria-label') || named || labelText(node.labels?.[0]) || caption || attr('placeholder') ||
      (editable || (point && node.childElementCount && !node.matches(selector))?'':labelText(node)) || attr('title') || node.querySelector('img')?.alt || attr('name') || role;
    const name=redact(compact(label));
    const dialog=/^(?:yes|ok|okay|continue|proceed|next|finish|done)$/i.test(name)?
      node.closest('dialog,[role="dialog"],[role="alertdialog"]'):null;
    const context=dialog && (dialog.getAttribute('aria-label') || labelText(dialog.querySelector('h1,h2,h3,[role="heading"]')));
    const intent=compact([type,attr('name'),attr('autocomplete'),attr('id'),attr('data-action'),caption,
      context,attr('aria-label'),attr('title'),attr('placeholder')].join(' '),400);
    if (['password','file','hidden','date','datetime-local','time','month','week','number','tel','email','color'].includes(type) ||
        secret.test([intent,editable?label:''].join(' ')) ||
        (editable && node.closest('form')?.querySelector('input[type=password],input[autocomplete^="cc-"]'))) return;
    const form=node.form || node.closest('form');
    const formAction=form && (attr('formaction') || form.getAttribute('action') || location.href);
    let formURL;
    if (formAction) {
      try {formURL=new URL(formAction,document.baseURI).href;}
      catch {return;}
    }
    const privateForm=!!form && Array.from(form.elements).some(el=>
      ['password','file','tel','email'].includes(el.type) || secret.test(el.getAttribute('autocomplete')||''));
    const formHasInput=!!form && !editable && Array.from(form.elements).some(el=>
      (el.localName==='textarea' || (el.localName==='input' && ['text','url','search','number'].includes(el.type))) && !!el.value);
    const search=type==='search' || role==='searchbox' ||
      !!node.closest('[role=search]') || /\bsearch\b/i.test(name+' '+intent);
    const handler=attr('onclick')?.trim();
    // Keep handler text and form values in the isolated world. Only flags
    // describing potential side effects go to the local click policy.
    const handlerWords=handler?.replace(/\bclassList\s*\.\s*remove\b/g,'').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]/g,' ');
    const writes=/^(?:post|put|patch|delete)$/i.test(attr('data-method')||attr('data-turbo-method')||'') ||
      node.matches('[data-confirm],[hx-post],[hx-put],[hx-patch],[hx-delete]') ||
      (!!handlerWords && /\b(?:submit|send|share|buy|purchase|place order|checkout|add to cart|delete|post|put|patch|pay|remove|save|publish|upload|subscribe|unsubscribe|authorize|transfer|withdraw|log ?out|sign ?out|approve|confirm|redeem)\b/i.test(handlerWords));
    let href=tag==='a' && node.hasAttribute('href')?node.href:null;
    let target=tag==='a'?(node.target||document.querySelector('base[target]')?.target||''):'';
    // Links styled as buttons often use a fragment or a literal no-op.
    // Deliver a real pointer click so the page's own listener receives it.
    if (typeof href==='string') {
      const raw=attr('href').trim();
      if (/^javascript:\s*(?:void\s*\(\s*0\s*\))?\s*;?$/i.test(raw) ||
          ((!raw || raw==='#' || raw==='#!') && href.split('#')[0]===location.href.split('#')[0])) href=null;
    }
    // Some sites use a button for a link. Accept only a single, literal
    // window.open call and navigate directly, without executing its script.
    if (!form && (tag==='button'||tag==='a')) {
      const popup=handler?.match(/^(?:return\s+)?window\.open\(\s*(["'])([^"'\\\s]+)\1(?:\s*,\s*["']_blank["'](?:\s*,\s*["'](?:noopener|noreferrer|noopener,noreferrer)["'])?)?\s*\)\s*;?(?:\s*return\s+false\s*;?)?$/i);
      if (popup) {
        try {href=new URL(popup[2],document.baseURI).href;target='_blank';}
        catch {return;}
      }
    }
    const newTab=!!target && !['_self','_parent','_top'].includes(target.toLowerCase?.());
    const filled=editable && !!(node.isContentEditable?node.textContent:node.value);
    const expanded=attr('aria-expanded') ?? (tag==='summary'?String(!!node.parentElement?.open):undefined);
    return {role,name,x,y,href:typeof href==='string'?href:null,intent,editable:editable && !node.readOnly,
      currentPage:typeof href==='string' && href===location.href && !location.hash,
      formURL,privateForm,formHasInput,writes,formTarget:form && (attr('formtarget')||form.getAttribute('target')),
      search,filled,expanded,expands:expanded!==undefined,toggle:node.hasAttribute('aria-pressed'),
      checked:['checkbox','radio'].includes(type)?node.checked:attr('aria-checked') ?? undefined,
      download:node.hasAttribute('download'),custom:node.hasAttribute('onclick')||node.hasAttribute('ping'),newTab,
      submit:!!form && ['submit','reset','image'].includes(node.type),inForm:!!form};
  }
  // Vision never walks the page for candidate actions. This local guard
  // reports only viewport geometry and boxes to cover in the screenshot.
  function privacyLayout() {
    const masks=[];
    for (const el of document.querySelectorAll('input,textarea,select,[contenteditable]:not([contenteditable="false" i]),[role=textbox],[role=searchbox]')) {
      if (el.localName==='input' && ['button','submit','reset','image','checkbox','radio','range','hidden'].includes(el.type)) continue;
      if (['input','textarea'].includes(el.localName) && el.type!=='password' && !el.value) continue;
      const rect=el.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.right<=0 || rect.left>=innerWidth || rect.bottom<=0 || rect.top>=innerHeight) continue;
      masks.push([Math.floor(rect.left),Math.floor(rect.top),Math.ceil(rect.right),Math.ceil(rect.bottom)]);
    }
    return {status:'ok',width:innerWidth,height:innerHeight,ratio:devicePixelRatio,
      left:Math.round(scrollX),top:Math.round(scrollY),masks};
  }
  if (request.kind==='visionLayout') return privacyLayout();
  if (request.kind==='visionTarget') {
    // A model-selected point is immutable. Hit testing can veto an action,
    // but it cannot choose, center, or relocate a target for the model.
    const point=request.point;
    const top=point?hit(point.x,point.y):focus();
    if (!point && (!top || top===document.body)) return {status:'ok',empty:true};
    if (!top) return stale;
    // These controls live in separate documents. A check on the frame
    // element alone would not catch a payment or a private field inside it.
    if (top.matches('iframe,frame,embed,object')) return {status:'ok',blocked:true};
    const node=point?(top.closest(selector)||top):top;
    const info=describe(node,point);
    if (!info) return {status:'ok',blocked:true};
    state.controls=[{node,info,point,handler:node.getAttribute('onclick')}];
    return {status:'ok',info,focused:focus()===node};
  }
  if (request.kind==='snapshot' || request.kind==='visionStart') {
    if (!document.body) return {status:'loading'};
    const current=state||{abort:new AbortController()};
    if (!state) {
      globalThis.wayfinderSession=current;
      // Detect manual takeover, without capturing any user-entered text.
      const interrupt=e=>{
        if (!e.isTrusted) return;
        const armed=current.expected;
        if (armed && armed.expires>performance.now() && e.type===armed.type &&
            (e.type==='keydown'?e.key===armed.key:
              Math.abs(e.clientX-armed.x)<3 && Math.abs(e.clientY-armed.y)<3)) {
          if (e.type==='pointerdown') current.pointerDown=true;
          current.expected=null;
          return;
        }
        current.manual=true;
      };
      for (const type of ['pointerdown','keydown','wheel','touchstart'])
        window.addEventListener(type,interrupt,{capture:true,passive:true,signal:current.abort.signal});
      window.addEventListener('click',e=>{
        if (e.isTrusted && current.pointerDown && e.composedPath().includes(current.pointerTarget)) current.clicked=true;
      },{capture:true,passive:true,signal:current.abort.signal});
      window.addEventListener('pagehide',()=>{
        current.abort.abort();
        delete globalThis.wayfinderSession;
      },{once:true,signal:current.abort.signal});
    }
    current.href=location.href;
    current.generation=request.generation;
    current.controls=[];
    current.expected=null;
    if (request.kind==='visionStart') return privacyLayout();
    const active=focus();
    const controls=[], parts=[];
    let length=0, count=0;
    const roots=[document.body];
    // Only visible text nodes are used. Never read values from inputs, drafts,
    // editable regions, scripts or frames into the model context.
    for (const root of roots) {
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{
        acceptNode(node) {
          if (node.nodeType===1 && node.matches('script,style,noscript,template,iframe,object,embed,[hidden],[inert],[aria-hidden="true"]'))
            return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let node;
      while ((node=walker.nextNode()) && count++<18000) {
        if (node.nodeType===1) {
          if (node.shadowRoot && roots.length<60) roots.push(node.shadowRoot);
          if (controls.length>=80 || !node.matches(selector)) continue;
          const info=describe(node);
          if (!info) continue;
          const id=controls.length+1;
          controls.push({...info,id});
          current.controls.push({node,info,handler:node.getAttribute('onclick')});
        } else if (length<6500 && node.parentElement && !node.parentElement.isContentEditable &&
            !node.parentElement.closest(privateText)) {
          const closed=node.parentElement.closest('details:not([open])');
          if (closed && !closed.querySelector(':scope > summary')?.contains(node)) continue;
          const text=compact(node.nodeValue,1400);
          if (!text) continue;
          const range=document.createRange();
          range.selectNodeContents(node);
          const box=range.getBoundingClientRect();
          if (box.width>0 && box.height>0 && box.bottom>0 && box.top<innerHeight &&
              box.left<innerWidth && box.right>0 && node.parentElement.checkVisibility({opacityProperty:true,visibilityProperty:true})) {
            parts.push(redact(text));
            length+=text.length;
          }
        }
      }
    }
    const focused=current.controls.findIndex(c=>c.node===active)+1;
    return {status:'ok',generation:request.generation,origin:location.origin,title:redact(compact(document.title,160)),
      text:parts.join('\n').slice(0,6500),controls,focused:focused||null,
      unlistedFocus:!!active && active!==document.body && !focused,
      scrollTop:Math.round(scrollY),scroll:{above:scrollY>1,below:scrollY+innerHeight<document.documentElement.scrollHeight-1},
      width:innerWidth,height:innerHeight};
  }
  if (request.kind==='watch') return {status:'ok'};
  if (request.kind==='receipt') return {status:'ok',down:!!state.pointerDown,clicked:!!state.clicked};
  let point={x:Math.round(innerWidth*.5),y:Math.round(innerHeight*.55)};
  if (request.id!=null) {
    const item=state.controls[request.id-1];
    if (!item || item.handler!==item.node.getAttribute('onclick')) return stale;
    const info=describe(item.node,item.point);
    // Panel open/close can reflow the tab. Relocate the same DOM node only
    // before moving the pointer, then demand an exact match at mouse-down.
    if (request.locate && info && !item.point) {
      item.info.x=info.x;
      item.info.y=info.y;
    }
    if (request.typed!==undefined && info?.editable) {
      const value=item.node.isContentEditable?item.node.textContent:item.node.value;
      if (value!==request.typed) return stale;
      info.filled=item.info.filled;
    }
    if (!info || JSON.stringify(info)!==JSON.stringify(item.info)) return stale;
    if (request.focus && focus()!==item.node) return {status:'focus'};
    if (request.event==='pointerdown') {
      state.pointerTarget=item.node;
      state.pointerDown=state.clicked=false;
    }
    point={x:info.x,y:info.y};
  } else if (request.focus && focus()!==document.body) return stale;
  if (request.event) state.expected={...point,type:request.event,key:request.key,expires:performance.now()+350};
  return {status:'ok',...point};
}
