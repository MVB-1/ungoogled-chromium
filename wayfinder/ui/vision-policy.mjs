import {policy} from './live-policy.mjs';
import {toViewport} from './vision-frame.mjs';
import {home} from './sites.mjs';

const invalid=reason=>({action:'invalid',reason});
const safeLabel=(value,otherwise)=>typeof value==='string' && value.trim() ?
  value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,90) : otherwise;

// A separate projection for the image API. No DOM snapshots, accessibility
// labels, URLs with paths, page titles or earlier text-mode excerpts.
export function visualView(view) {
  return {
    blank:view.origin===home||undefined,
    width:view.screenWidth,height:view.screenHeight,
    tabs:(view.tabs||[]).map(({tab,host,opened,current,closeOnFinish})=>({tab,host,opened,current,closeOnFinish}))
  };
}

export async function visualAction(proposal,view,goal,startCounter,guard) {
  const kind=proposal?.action;
  if (!['click','hover','type','press'].includes(kind))
    return policy(proposal,view,goal,startCounter);
  if (view.origin===home || !view.image) return invalid('Open a site before interacting with the image.');
  if (proposal.id!=null || proposal.selector!=null || proposal.script!=null)
    return invalid('Use a point from the current image, without selectors or IDs.');
  const point=kind==='press'?null:toViewport(proposal,view);
  if (!point && kind!=='press') return invalid('Use integer x and y from 0 to 1000 on the current screenshot.');

  // Pointing uses the model and the masked pixels. The local page guard
  // can veto a target but cannot locate or relocate a control.
  const checked=await guard(point);
  if (checked.blocked) return {action:'handoff',reason:'The chosen point is protected or unavailable. No input was sent.'};
  if (checked.empty) {
    if (kind==='press' && ['Tab','Escape'].includes(proposal.key))
      return {action:kind,key:proposal.key,label:'Press '+proposal.key};
    const key=policy({action:kind,key:proposal.key},{...view,controls:[],focused:null},goal,startCounter);
    return key.action==='invalid'?invalid('Click the intended visible control to focus it before pressing that key.'):key;
  }
  const observed=checked.info;
  const label=safeLabel(proposal.label,point?'target at '+proposal.x+', '+proposal.y:'focused control');
  const control={...observed,id:1,name:label,intent:[observed.name,observed.intent].join(' ')};
  const a=policy({...proposal,id:1},{...view,controls:[control],focused:checked.focused?1:null},goal,startCounter);
  if (a.action==='handoff'||a.action==='invalid') return a;
  // Always deliver a trusted click at the predicted point, including links.
  // Navigation is detected from the browser events that follow the click.
  if (a.newTab && observed.href) {
    a.expectedChild=observed.href;
    a.separateLink=!observed.newTab;
  }
  delete a.navigateTo;
  if (kind==='click') a.label='Click “'+label+'”'+(a.newTab?' in a new tab':'');
  a.searchSubmit=!!(observed.search && ((kind==='press' && a.key==='Enter') ||
    (kind==='click' && (observed.submit || (observed.inForm && observed.role==='button')))));
  if (point) a.position=proposal.x+','+proposal.y;
  return a;
}
