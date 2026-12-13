// This policy runs in the extension. A model can name a current element, never
// a coordinate, a selector, an arbitrary key sequence, a command or a script.
const sensitive = /\b(?:sign\s*(?:in|up|out)|log\s*(?:in|out)|authenticate|password|passcode|captcha|verify|credit card|billing|cvv|checkout|pay(?:ment)?|purchase|place order|buy|add to (?:cart|bag)|subscribe|unsubscribe|book now|donate|transfer|delete|remove|archive|report|block|post|publish|send|share|upload|download|install|attach|accept|allow|authorize|confirm|agree|join|follow|like|invite|submit|save|apply changes|create account|connect wallet|reset|revoke|redeem)\b/i;
const simple = /^(?:next(?: page)?|prev(?:ious)?(?: page)?|first page|last page|read more|show (?:more|less|details)|load more|more results|expand|collapse|menu|open menu|close menu|details|table of contents|search|open search|view details|filters?|sort by|magnify|zoom (?:in|out))$/i;
const keys = new Set(['Tab','Enter','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','PageDown','PageUp','Home','End']);
const pageKeys = new Set(['PageDown','PageUp','Home','End']);
const clean = (x,n=250) => typeof x==='string'?x.trim().slice(0,n):'';
const handoff = reason=>({action:'handoff',reason});
const bad = reason=>({action:'invalid',reason});
const untrustedChars = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
export function usable(url) {
  try {
    const u=new URL(url);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password &&
      !['chromewebstore.google.com','chrome.google.com'].includes(u.hostname);
  } catch {return false;}
}
export function policy(proposal, view) {
  if (!proposal || typeof proposal.action!=='string') return bad('Choose one action.');
  const action=proposal.action;
  if (action==='finish') return clean(proposal.answer)?{action,answer:clean(proposal.answer,12000)}:bad('Provide an answer.');
  if (action==='handoff') return handoff(clean(proposal.reason,700)||'Please handle this step yourself.');
  if (action==='wait') return {action,seconds:Math.max(1,Math.min(8,Math.round(Number(proposal.seconds)||1))),label:'Wait for the page'};
  if (action==='scroll') {
    if (!['down','up'].includes(proposal.direction)) return bad('Scroll up or down.');
    return {action,direction:proposal.direction,label:'Scroll '+proposal.direction};
  }
  if (!['type','press','click','hover'].includes(action)) return bad('Unsupported action. Use a visible control or finish.');
  if (action==='press' && !keys.has(proposal.key)) return handoff('That keyboard shortcut is outside this tab’s input controls.');
  if (action==='press' && pageKeys.has(proposal.key) && !view.focused && !view.unlistedFocus)
    return {action,key:proposal.key,label:'Press '+proposal.key};
  const id=proposal.id ?? (action==='press'?view.focused:undefined);
  const c=Number.isInteger(id) && view.controls.find(item=>item.id===id);
  if (!c) return bad('Use an id from the latest visible controls.');
  const label=clean(c.name,110)||c.role;
  const item={action,id};
  if (c.blocked || c.download || (c.href && !usable(c.href)))
    return handoff('This control requires you to take over. No input was sent.');
  const submits=c.submit || (action==='press' && proposal.key==='Enter' && c.inForm) ||
    (action==='type' && proposal.submit===true);
  if (c.privateForm && (c.editable || submits))
    return handoff('This form includes personal or sign-in fields. Handle it directly.');
  if (submits && ((c.formURL && !usable(c.formURL)) || (c.formTarget && c.formTarget!=='_self')))
    return handoff('This form has a separate destination. Handle it directly.');
  const formDestination=submits && c.formURL?new URL(c.formURL).origin:undefined;
  let path='';
  if (c.href) {
    const u=new URL(c.href);
    try {path=decodeURIComponent(u.pathname+u.search+u.hash).replace(/[-_+]/g,' ');}
    catch {return handoff('Check this link yourself.');}
  }
  if (formDestination) {
    try {path+=' '+decodeURIComponent(new URL(c.formURL).pathname);}
    catch {return handoff('Check this form yourself.');}
  }
  const intent=[c.name,c.intent,path].join(' ').normalize('NFKC').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_]/g,' ');
  if (sensitive.test(intent))
    return handoff('Handle “'+label+'” yourself. I stopped before any input on this control.');
  if (action==='hover') return {...item,label:'Hover over “'+label+'”'};
  if (action==='type') {
    if (!c.editable) return bad('Choose a visible text field for typing.');
    if (typeof proposal.text!=='string' || !proposal.text.trim() || proposal.text.length>1600 ||
        untrustedChars.test(proposal.text)) return bad('Type a single, non-empty line up to 1,600 characters.');
    if (c.filled) return handoff('“'+label+'” already contains text. Clear it yourself if you want me to type here.');
    if (proposal.submit!==undefined && typeof proposal.submit!=='boolean') return bad('Use a boolean submit value.');
    if (proposal.submit && !c.search) return handoff('Only search fields support a combined type and Enter action.');
    return {...item,text:proposal.text,submit:proposal.submit===true,review:true,destination:formDestination,
      label:'Type into “'+label+'”'+(proposal.submit===true?' and press Enter':''),
      explanation:'The site can read this text immediately, even before a form is submitted.'};
  }
  if (action==='press') {
    if (view.focused!==id) return bad('Press a key only on the focused control. Click it first.');
    const key=proposal.key;
    if (key==='Enter' && !c.search && (c.editable || c.submit || c.inForm))
      return handoff('Please handle this form submission yourself.');
    if (key!=='Enter' || c.search) {
      return {...item,key,label:'Press '+key+' on “'+label+'”',destination:formDestination,
        review:!!(key==='Enter' || c.inForm || c.editable || ['option','slider','combobox','listbox'].includes(c.role)),
        explanation:'The page may respond to this key or receive the current field contents.'};
    }
    item.key=key;
  }
  const verb=action==='press'?'Press Enter on':'Click';
  if (c.currentPage && !c.custom)
    return bad('Already on the page for “'+label+'”. Read it or choose a different control.');
  if (c.submit && !c.search) return handoff('Please submit this form yourself.');
  const href=c.href && new URL(c.href);
  const navigation=!!href && href.origin===view.origin && !href.search && !c.inForm && !c.custom;
  const disclosure=!href && !c.custom && !c.inForm && !c.submit && (c.role==='summary' || c.expands);
  const passive=navigation || disclosure || (!c.custom && !c.inForm && !c.submit && !href && simple.test(label)) ||
    (c.search && c.editable && !c.custom && !c.filled);
  return {...item,label:verb+' “'+label+'”',review:!passive,
    destination:href?.origin||formDestination,explanation:'Review this control first. The page may change or open another site.'};
}

export function modelView(view) {
  return {
    origin:view.origin,title:view.title,text:view.text,focused:view.focused,
    scroll:view.scroll,
    controls:view.controls.map(({id,name,role,editable,filled,search,expanded,checked,currentPage})=>
      ({id,name,role,editable:editable||undefined,filled:filled||undefined,search:search||undefined,
        expanded,checked,currentPage:currentPage||undefined}))
  };
}
