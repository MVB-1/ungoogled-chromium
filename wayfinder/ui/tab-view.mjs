// This single, fixed function runs only in an isolated world of the chosen
// top frame. Its arguments are data. The model never supplies executable code.
export function tabView(request) {
  const compact=(value,n=120)=>String(value||'').replace(/\s+/g,' ').trim().slice(0,n);
  const redact=s=>s.replace(/\b(?:sk-[a-z0-9_-]{15,}|gh[pousr]_[a-z0-9_]{16,}|bearer\s+\S+|(?:\d[ -]?){13,19})\b/gi,'[hidden]');
  const selector='a[href],button,summary,input,textarea,select,[contenteditable="true"],[contenteditable=""],[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="switch"],[role="combobox"],[role="searchbox"],[role="textbox"],[aria-expanded],[tabindex]:not([tabindex="-1"])';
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
  if (request.kind!=='snapshot' && (!state || request.generation!==state.generation || location.href!==state.href))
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
  function describe(node) {
    if (!node.isConnected || node.matches(':disabled,[aria-disabled="true"]') ||
        node.closest('template,[inert],[hidden],[aria-hidden="true"]')) return;
    if (!node.checkVisibility({opacityProperty:true,visibilityProperty:true})) return;
    const rect=node.getBoundingClientRect();
    const l=Math.max(rect.left,0), t=Math.max(rect.top,0);
    const r=Math.min(rect.right,innerWidth), b=Math.min(rect.bottom,innerHeight);
    if (r-l<4 || b-t<4) return;
    const x=Math.floor((l+r)/2),y=Math.floor((t+b)/2);
    const top=hit(x,y);
    if (!top || !node.contains(top) || (top!==node && top.closest(selector)!==node)) return;
    const tag=node.localName;
    const type=(node.getAttribute('type')||'').toLowerCase();
    const editable=(tag==='input' && ['','text','search','url','tel','email'].includes(type)) ||
      tag==='textarea' || node.isContentEditable;
    const role=compact(node.getAttribute('role') || (tag==='a'?'link':editable?'textbox':tag==='input'?type:tag),36);
    const attr=node.getAttribute.bind(node);
    const named=(attr('aria-labelledby')||'').split(/\s+/).slice(0,4)
      .map(id=>labelText(node.getRootNode().getElementById?.(id))).join(' ').trim();
    const label=attr('aria-label') || named || labelText(node.labels?.[0]) || attr('placeholder') ||
      (editable?'':labelText(node)) || attr('title') || node.querySelector('img')?.alt || attr('name') || role;
    const name=redact(compact(label));
    const intent=compact([type,attr('name'),attr('autocomplete'),attr('id'),attr('aria-label'),attr('title'),attr('placeholder')].join(' '),320);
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
    const search=type==='search' || role==='searchbox' ||
      !!node.closest('[role=search]') || /\bsearch\b/i.test(name+' '+intent);
    let href=tag==='a'?node.href:null;
    let target=tag==='a'?(node.target||document.querySelector('base[target]')?.target||''):'';
    // Some sites use a button for a link. Accept only a single, literal
    // window.open call and navigate directly, without executing its script.
    if (!form && (tag==='button'||tag==='a')) {
      const handler=attr('onclick')?.trim();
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
      formURL,privateForm,formTarget:form && (attr('formtarget')||form.getAttribute('target')),
      search,filled,expanded,expands:expanded!==undefined,checked:node.checked ?? attr('aria-checked') ?? undefined,
      download:node.hasAttribute('download'),custom:node.hasAttribute('onclick')||node.hasAttribute('ping'),newTab,
      submit:!!form && ['submit','reset','image'].includes(node.type),inForm:!!form};
  }
  if (request.kind==='snapshot') {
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
          current.controls.push({node,info});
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
    if (!item) return stale;
    const info=describe(item.node);
    // Panel open/close can reflow the tab. Relocate the same DOM node only
    // before moving the pointer, then demand an exact match at mouse-down.
    if (request.locate && info) {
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
