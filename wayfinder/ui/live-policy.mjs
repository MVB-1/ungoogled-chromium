import {usable,browseAddress,requestedSite,sitesInGoal,home} from './sites.mjs';
import {requestsNewTab} from './tab-commands.mjs';
export {usable};
// A live plan can select a control or a site from the user's request. It
// cannot supply coordinates, selectors, arbitrary key sequences or scripts.
const sensitive = /\b(?:sign\s*(?:in|up|out)|log\s*(?:in|out)|authenticate|password|passcode|captcha|verify|credit card|billing|cvv|checkout|pay(?:ment)?|purchase|place order|buy|add to (?:cart|bag)|subscribe|unsubscribe|book now|donate|transfer|delete|remove|archive|report|block|post|publish|send|share|upload|download|install|attach|accept|allow|authorize|confirm|agree|join|follow|like|invite|submit|save|apply changes|create account|connect wallet|reset|revoke|redeem)\b/i;
// A site can use arbitrary labels and JavaScript for ordinary browsing.
// Review an input for a specific effect, never for an unfamiliar label.
const mutation=/\b(?:register|sign contract|approve|reject|unsubscribe|unfollow|unlike|vote|repost|retweet|resend|erase|discard|withdraw|deposit|charge|refund|place bid|order now|start trial|upgrade plan|renew|cancel (?:order|subscription|booking)|claim reward|grant access|enable notifications|add (?:payment|friend)|update (?:profile|account|settings)|change (?:email|plan)|mark as (?:read|unread)|opt (?:in|out))\b/i;
const choices=new Set(['checkbox','radio','switch','slider','option','select','listbox','menuitemcheckbox','menuitemradio','spinbutton']);
function clickReview(c) {
  if (c.toggle || c.checked!==undefined || choices.has(c.role))
    return 'This control changes a selection or setting that the site may save.';
  if (c.submit || (c.search && c.inForm && !c.editable))
    return 'The site can receive the current search terms.';
  if (c.inForm && !c.editable && c.formHasInput)
    return 'This form already contains information that the site could receive.';
}
const keys = new Set(['Tab','Enter','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','PageDown','PageUp','Home','End']);
const pageKeys = new Set(['PageDown','PageUp','Home','End']);
const clean = (x,n=250) => typeof x==='string'?x.trim().slice(0,n):'';
const handoff = reason=>({action:'handoff',reason});
const bad = reason=>({action:'invalid',reason});
const untrustedChars = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
export function policy(proposal, view, goal='', startCounter=1) {
  if (!proposal || typeof proposal.action!=='string') return bad('Choose one action.');
  const action=proposal.action;
  if (action==='finish') return clean(proposal.answer)?{action,answer:clean(proposal.answer,12000)}:bad('Provide an answer.');
  if (action==='handoff') return handoff(clean(proposal.reason,700)||'Please handle this step yourself.');
  if (['switchTab','closeTab','switch_tab','close_tab'].includes(action)) {
    const t=Number.isInteger(proposal.tab) && view.tabs?.find(t=>t.tab===proposal.tab);
    if (!t) return bad('Use a tab number from the current task.');
    const close=action==='closeTab'||action==='close_tab';
    if (close) return bad(t.closeOnFinish?'The browser will close that tab automatically after finish. Finish with the answer.':
      'The user has not requested closing this tab. Leave it open.');
    if (t.current) return bad('You are already on this tab.');
    return {action:'switchTab',tab:t.tab,review:false,label:'Switch to tab '+t.tab+' · '+t.host};
  }
  if (action==='open') {
    // The new-tab search fallback opens an empty homepage only. Sending
    // the search terms still requires an independent typing decision.
    const search=proposal.site==='search' && view.origin===home && !sitesInGoal(goal).length;
    const url=search?'https://duckduckgo.com/':requestedSite(goal,proposal.site??proposal.url);
    if (!url) return bad('Open only a website named by the user. Otherwise choose a visible link.');
    const destination=new URL(url).origin;
    const newTab=proposal.newTab===true || (requestsNewTab(goal) && !view.tabs?.some(t=>t.tab>startCounter));
    return {action,navigateTo:url,destination,newTab,review:false,label:'Open '+new URL(url).host+(newTab?' in a new tab':'')};
  }
  if (view.origin===home) return bad('This is a new tab. Use open for the website in the goal.');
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
  if (c.privateForm && (c.editable || submits || !c.href))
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
  if (sensitive.test(intent) || mutation.test(intent) || c.writes)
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
    if (key==='Enter' && !c.href && !c.search && (c.editable || c.submit || c.inForm))
      return handoff('Please handle this form submission yourself.');
    if (key!=='Enter' || (c.search && !c.href)) {
      return {...item,key,label:'Press '+key+' on “'+label+'”',destination:formDestination,
        review:!!(key==='Enter' || c.inForm || c.editable || ['option','slider','combobox','listbox'].includes(c.role)),
        explanation:'The page may respond to this key or receive the current field contents.'};
    }
    item.key=key;
  }
  const verb=action==='press'?'Press Enter on':'Click';
  const separate=c.newTab || proposal.newTab===true || (requestsNewTab(goal) && !view.tabs?.some(t=>t.tab>startCounter));
  if (c.currentPage && !c.custom && !separate)
    return bad('Already on the page for “'+label+'”. Read it or choose a different control.');
  if (c.submit && !c.search) return handoff('Please submit this form yourself.');
  const href=c.href && new URL(c.href);
  if (href && !browseAddress(href.href,view.origin))
    return handoff('This link may contain private data, start a download or change an account. I left it unopened.');
  // Follow the checked address directly without running custom handlers.
  const navigation=!!href && !c.submit && !c.editable;
  const newTab=navigation && !!separate;
  const direct=navigation && (newTab || href.origin!==view.origin || c.custom || c.inForm);
  const explanation=direct?undefined:clickReview(c);
  return {...item,label:(direct?'Open':verb)+' “'+label+'”'+(newTab?' in a new tab':''),review:!!explanation,newTab,
    navigateTo:direct?href.href:undefined,destination:href?.origin||formDestination,explanation};
}

export function modelView(view) {
  return {
    origin:view.origin,title:view.title,text:view.text,focused:view.focused,
    scroll:view.scroll,tabs:view.tabs,
    controls:view.controls.map(({id,name,role,editable,filled,search,expanded,checked,currentPage,href,newTab})=>
      ({id,name,role,editable:editable||undefined,filled:filled||undefined,search:search||undefined,
        expanded,checked,currentPage:currentPage||undefined,newTab:newTab||undefined,host:usable(href)?new URL(href).host:undefined}))
  };
}
