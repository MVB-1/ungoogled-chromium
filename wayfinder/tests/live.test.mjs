import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {modelView,policy,usable} from '../ui/live-policy.mjs';
import {runLive} from '../ui/live-run.mjs';
import {TabDriver} from '../ui/tab-driver.mjs';
import {livePlan,settings} from '../agent/model.mjs';
import {origin,seedButton} from '../agent/service.mjs';

const site='https://shop.example';
const link={id:1,role:'link',name:'Catalog',href:site+'/pages/1',x:150,y:250,intent:'catalog-id'};
const search={id:2,role:'searchbox',name:'Search this site',editable:true,search:true,inForm:true};
const button={id:3,role:'button',name:'My list'};
const view={controls:[link,search,button],origin:site,focused:null,title:'Explore',text:'Catalog',
  scroll:{above:false,below:true}};
const click={action:'click',id:1};
const type={action:'type',id:2,text:'map prices',submit:true};
const finish={action:'finish',answer:'Done'};
const onLink=change=>({...view,controls:[{...link,...change}]});

test('only ordinary website tabs are eligible',()=>{
  for (const value of ['about:blank','file:///notes','data:text/plain,x','javascript:alert(1)',
    'chrome://settings','chrome-extension://abc/','https://chromewebstore.google.com/',
    'https://someone:password@example.com','not a url',undefined]) assert.equal(usable(value),false);
  assert.equal(usable(site),true);
  assert.equal(usable('http://localhost:4444/'),true);
});
test('only a fresh profile receives the toolbar default',()=>{
  const data=mkdtempSync(join(tmpdir(),'wayfinder-seed-'));
  const file=join(data,'Browser','Default','Preferences');
  seedButton(data);
  assert.deepEqual(JSON.parse(readFileSync(file)).extensions.pinned_extensions,[new URL(origin).hostname]);
  const choice='{"extensions":{"pinned_extensions":["custom"]}}';
  writeFileSync(file,choice);
  seedButton(data);
  assert.equal(readFileSync(file,'utf8'),choice);
});
test('each release uses a fresh worker URL so existing profiles cannot retain the old click rules',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../ui/manifest.json',import.meta.url)));
  const entry=manifest.background.service_worker;
  assert.equal(entry,'worker-'+manifest.version+'.js');
  assert.ok(readFileSync(new URL('../ui/'+entry,import.meta.url),'utf8').length);
});
test('model context excludes href, DOM metadata, form values and coordinates',()=>{
  const safe=modelView({...view,cookies:'secret',controls:[{...link,href:site+'?private',value:'sensitive'}]});
  assert.equal(safe.controls[0].name,'Catalog');
  assert.doesNotMatch(JSON.stringify(safe),/secret|private|catalog-id|sensitive|150|250/);
});
test('disallow arbitrary code, coordinates, selectors, keyboard shortcuts and made-up targets',()=>{
  for (const action of [{action:'evaluate',script:'alert(1)'},{action:'navigate',url:site},
    {action:'click',x:12,y:32},{action:'hover',selector:'#target'},{action:'click',id:99},
    {action:'press',key:'Ctrl+L',id:1},{action:'press',key:'a',id:1},
    {action:'scroll',direction:'side'},{action:'type',id:1,text:'abc'}])
    assert.ok(['invalid','handoff'].includes(policy(action,view).action),JSON.stringify(action));
  const allowed=policy({...click,url:'https://other.example',x:53,js:'unsafe'},view);
  assert.equal(allowed.review,false);
  assert.equal(allowed.x,undefined);
  assert.equal(allowed.url,undefined);
  assert.equal(allowed.js,undefined);
});
test('ordinary links and browsing buttons work without guiding or approving each step',()=>{
  for (const change of [{href:'https://another.example/'},{href:site+'?q=a'},{custom:true},
    {inForm:true},{href:site+'?id=2',expands:true}]) assert.equal(policy(click,onLink(change)).review,false);
  assert.equal(policy(click,onLink({custom:true})).navigateTo,link.href);
  assert.equal(policy(click,onLink({href:'https://another.example/'})).navigateTo,'https://another.example/');
  assert.equal(policy({...click,id:3},view).review,false);
  assert.equal(policy(click,onLink({role:'summary',name:'Map prices',href:null})).review,false);
  assert.equal(policy(click,onLink({role:'button',name:'Next page',href:null})).review,false);
  assert.equal(policy(click,onLink({role:'button',name:'Next page',href:null,custom:true})).review,false);
  assert.equal(policy(click,onLink({currentPage:true})).action,'invalid');
  assert.equal(modelView(onLink({currentPage:true})).controls[0].currentPage,true);
});
test('VIEW, custom controls, buttons in empty forms and site-specific labels get a trusted click',()=>{
  for (const props of [
    {name:'VIEW'},{name:'View',custom:true},{name:'Room inventory',role:'link',custom:true},
    {name:'VIEW',inForm:true,custom:true},{name:'East room',role:'tab'},{name:'Voir la carte'},
    {name:'Anzeige',custom:true},{name:'おすすめ'},{name:'Trail overview'},
  ]) {
    const page={...view,focused:1,controls:[{role:'button',id:1,...props}]};
    for (const action of [click,{action:'press',id:1,key:'Enter'}]) {
      if (props.inForm && action.action==='press') continue;
      const result=policy(action,page);
      assert.equal(result.action,action.action,props.name);
      assert.equal(result.review,false,props.name);
      assert.equal(result.explanation,undefined);
      assert.equal(result.navigateTo,undefined);
    }
  }
});
test('risky VIEW lookalikes are blocked or reviewed for the particular effect',()=>{
  const choose=props=>policy(click,{...view,controls:[{id:1,role:'button',name:'VIEW',custom:true,...props}]});
  for (const props of [{privateForm:true,inForm:true},{intent:'checkoutButton'},{intent:'deleteItem'},
    {writes:true},{submit:true,inForm:true},{name:'Authorize payment'},{name:'Start trial'},
    {name:'Withdraw'},{name:'Update profile'},{name:'Send message'},{href:'https://shop.example/pay'}])
    assert.equal(choose(props).action,'handoff',JSON.stringify(props));
  for (const props of [{toggle:true},{role:'switch'},{role:'checkbox'},{checked:false},
    {inForm:true,formHasInput:true},{search:true,inForm:true},{submit:true,search:true}]) {
    const result=choose(props);
    assert.equal(result.review,true,JSON.stringify(props));
    assert.match(result.explanation,/setting|search terms|information/);
  }
});
test('sensitive actions require a manual handoff even when labeled as navigation',()=>{
  for (const change of [{name:'Pay now'},{name:'Send message'},{name:'Remove address'},
    {intent:'placeOrderButton'},{intent:'form-submit'},{href:site+'/account/log-out'},
    {href:site+'/#/delete'},{href:site+'/checkout'},{href:site+'/%62uy'},{download:true},
    {href:'mailto:one@example.com'},{href:'javascript:void(0)'},{submit:true}])
    assert.equal(policy(click,onLink(change)).action,'handoff',JSON.stringify(change));
});
test('typing is exact, independently reviewed and cannot replace user data',()=>{
  const approved=policy(type,view);
  assert.equal(approved.text,type.text);
  assert.equal(approved.review,true);
  assert.equal(approved.submit,true);
  for (const text of ['','\t','x\ny','a\u202eb','x'.repeat(1601)]) assert.equal(policy({...type,text},view).action,'invalid');
  assert.equal(policy({...type,submit:'true'},view).action,'invalid');
  assert.equal(policy(type,{...view,controls:[{...search,filled:true}]}).action,'handoff');
  const other={...view,controls:[{...search,search:false}]};
  assert.equal(policy(type,other).action,'handoff');
  assert.equal(policy({...type,submit:false},other).review,true);
});
test('keyboard control is tied to the observed focus and never submits a non-search field',()=>{
  const key={action:'press',id:2,key:'Enter'};
  assert.equal(policy(key,view).action,'invalid');
  assert.equal(policy(key,{...view,focused:2}).review,true);
  assert.equal(policy(key,{...view,focused:2,controls:[{...search,search:false}]}).action,'handoff');
  assert.equal(policy({action:'press',key:'PageDown'},view).key,'PageDown');
  assert.equal(policy({action:'press',key:'PageDown'},{...view,unlistedFocus:true}).action,'invalid');
});
test('forms with private fields and non-web destinations cannot piggyback on a search',()=>{
  const withForm=extra=>({...view,controls:[{...search,...extra}]});
  for (const extra of [{privateForm:true},{formTarget:'_blank'},{formURL:'javascript:void(0)'},
    {formURL:site+'/checkout'}]) assert.equal(policy(type,withForm(extra)).action,'handoff');
  const review=policy(type,withForm({formURL:'https://search.example/path'}));
  assert.equal(review.destination,'https://search.example');
  assert.equal(review.review,true);
});
test('a changed model or endpoint stops a live plan before network access',async()=>{
  const config=settings({base:'http://localhost:1234/v1',model:'first'});
  const request={...config,view:modelView(view),goal:'test',history:[]};
  await assert.rejects(livePlan(config,'',{...request,model:'second'}),/settings changed/);
  await assert.rejects(livePlan(config,'',{...request,base:'http://localhost:8000'}),/settings changed/);
});
test('only a public site navigation from the clicked top frame can carry the task across sites',()=>{
  const destinations=[];
  const driver=new TabDriver({id:23,url:site},new AbortController().signal,()=>{},true,url=>destinations.push(url));
  Object.assign(driver,{attached:true,frame:'main',url:site});
  const event=(options={},tabId=23)=>driver.event({tabId},'Page.frameRequestedNavigation',{
    reason:'scriptInitiated',frameId:'main',url:'https://maps.example/guide',disposition:'currentTab',...options});
  event();
  driver.armNavigation();
  driver.activation.expires=0;
  event();
  driver.armNavigation();
  event({},24);
  event({frameId:'subframe'});
  event({reason:'formSubmissionPost'});
  event({disposition:'newTab'});
  event({url:'https://maps.example/checkout'});
  event({url:'chrome://settings'});
  event({url:'http://127.0.0.1:1234/'});
  event({url:site+'/catalogue'});
  assert.deepEqual(destinations,[]);
  event();
  event({url:'https://unrelated.example/'});
  assert.deepEqual(destinations,['https://maps.example/guide']);
});
function scenario(actions,override={}) {
  const controller=new AbortController(), performed=[], requests=[];
  const driver={open:async()=>{},current:async()=>({url:site}),snapshot:async()=>view,
    watch:()=>()=>{},check:async()=>{},perform:async a=>performed.push(a)};
  const opts={driver,tab:{url:site},stepLimit:10,base:'http://localhost:1234/v1',model:'local',
    session:{goal:'test',step:0,origin:site,history:[]},signal:controller.signal,
    propose:async input=>{requests.push(input);return actions.shift()||finish;},
    progress:()=>{},review:async()=>false,...override};
  return {run:()=>runLive(opts),driver,controller,performed,requests};
}
test('only a granted single action runs, then the agent observes again',async()=>{
  const prompts=[];
  const s=scenario([type,click,finish],{review:async(a,site)=>{prompts.push([a.text,site]);return true;}});
  assert.equal((await s.run()).kind,'answer');
  assert.deepEqual(prompts,[[type.text,site]]);
  assert.deepEqual(s.performed.map(a=>a.action),['type','click']);
  assert.equal(s.requests.length,3);
  assert.match(s.requests[1].history[0],/Input delivered/);
});
test('the model can choose an unfamiliar control and read its result without an approval round trip',async()=>{
  const s=scenario([click,finish],{review:async()=>assert.fail('A browsing click asked for confirmation')});
  s.driver.snapshot=async()=>({...view,controls:[{id:1,name:'VIEW',role:'button',custom:true}],
    text:s.performed.length?'17 printed maps':'Inventory'});
  assert.equal((await s.run()).kind,'answer');
  assert.equal(s.performed.length,1);
  assert.equal(s.requests[1].view.text,'17 printed maps');
});
test('a combined search cannot be submitted twice by switching controls',async()=>{
  for (const repeated of [{action:'press',id:2,key:'Enter'},{action:'click',id:3}]) {
    let reviews=0;
    const s=scenario([type,repeated,finish],{review:async()=>{reviews++;return true;}});
    s.driver.snapshot=async()=>({...view,focused:2,controls:[search,{...button,search:true,inForm:true,submit:true}]});
    assert.equal((await s.run()).kind,'answer');
    assert.equal(s.performed.length,1);
    assert.equal(reviews,1);
    assert.match(s.requests.at(-1).history.at(-1),/already submitted/);
  }
});
test('denying an action, cancelling an approval or stopping inference leaves the page untouched',async()=>{
  const deny=scenario([type]);
  assert.equal((await deny.run()).kind,'handoff');
  assert.equal(deny.performed.length,0);
  const late=scenario([],{propose:async()=>{late.controller.abort();return click;}});
  await assert.rejects(late.run(),{name:'AbortError'});
  assert.equal(late.performed.length,0);
  const cancel=scenario([type],{review:async()=>{cancel.controller.abort();return true;}});
  await assert.rejects(cancel.run(),{name:'AbortError'});
  assert.equal(cancel.performed.length,0);
});
test('stale input, crossing an origin and loops cannot silently continue',async()=>{
  const stale=scenario([click]);
  stale.driver.check=async()=>{throw Error('page changed');};
  await assert.rejects(stale.run(),/page changed/);
  assert.equal(stale.performed.length,0);
  const changed=scenario([click]);
  changed.driver.snapshot=async()=>({...view,origin:'https://another.example'});
  await assert.rejects(changed.run(),/site changed/);
  assert.equal(changed.requests.length,0);
  const loop=scenario([click,click,click,click]);
  await assert.rejects(loop.run(),/same step/);
  assert.equal(loop.performed.length,1);
  const denied=scenario([{action:'bad'},{action:'bad'},{action:'bad'}]);
  await assert.rejects(denied.run(),/valid control/);
  assert.equal(denied.performed.length,0);
});
