import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tabOrigin,home,browseAddress,firstRequest,sitesInGoal,requestedSite,matchesVisit} from '../ui/sites.mjs';
import {closeRequest,closeNumbers,requestsNewTab,useWindowPositions} from '../ui/tab-commands.mjs';
import {policy,modelView} from '../ui/live-policy.mjs';
import {runLive} from '../ui/live-run.mjs';

const original={number:1,origin:'https://www.directory.example',title:'Trail directory',opened:false};
const guide={number:2,origin:'https://guide.example',title:'Trail maps',opened:true};
const extra={number:5,origin:'https://guide.example',title:'Opening hours',opened:true};
const tabs=[original,guide];
const choices=(prompt,list=tabs,start=1,last=2)=>closeNumbers(closeRequest(prompt),list,start,last);

test('ordinary site openings need no approval and are bound to the actual user address',()=>{
  const goal='Could you please open Example.org/Guides?page=2 and compare with https://other.example/path.';
  const first='https://example.org/Guides?page=2';
  assert.deepEqual(sitesInGoal(goal),[first,'https://other.example/path']);
  assert.equal(firstRequest(goal),first);
  assert.equal(firstRequest('example.org'), 'https://example.org/');
  assert.equal(firstRequest('Open a new tab for example.org'), 'https://example.org/');
  assert.equal(firstRequest('Do not open example.org'),undefined);
  assert.equal(firstRequest('Explain whether I should open example.org'),undefined);
  assert.equal(requestedSite(goal,1),first);
  assert.equal(requestedSite(goal,2),'https://other.example/path');
  for (const bad of [0,3,-1,'other.example','example.org/Guides?page=3','https://another.com/','chrome://settings','file:///a',null])
    assert.equal(requestedSite(goal,bad),undefined,String(bad));
  const open=policy({action:'open',site:1,script:'invalid'},{origin:home},goal);
  assert.equal(open.review,false);
  assert.equal(open.navigateTo,first);
  assert.equal(open.script,undefined);
  assert.equal(policy({action:'open',site:8},{origin:home},goal).action,'invalid');
  assert.equal(policy({action:'click',id:1},{origin:home},goal).action,'invalid');
});

test('a new tab can open the default search homepage, never a model-provided query',()=>{
  const action={action:'open',site:'search',url:'https://evil.example/?q=private',query:'private'};
  const visit=policy(action,{origin:home},'Find public walking trails');
  assert.equal(visit.navigateTo,'https://duckduckgo.com/');
  assert.equal(visit.review,false);
  assert.equal(visit.query,undefined);
  assert.equal(policy(action,{origin:original.origin},'Find public walking trails').action,'invalid');
  assert.equal(policy(action,{origin:home},'Open example.org').action,'invalid');
});

test('a site name permits only a matching public homepage',()=>{
  assert.equal(requestedSite('Open Wikipedia and read the top story','wikipedia.org'),'https://wikipedia.org/');
  assert.equal(requestedSite('Find this on Wikipedia','https://en.wikipedia.org/'),'https://en.wikipedia.org/');
  assert.equal(requestedSite('Go to GitHub','github.com'),'https://github.com/');
  for (const choice of ['https://attacker.org','session.wikipedia.org','http://wikipedia.org','wikipedia.org:5678',
    'wikipedia.org/?q=some-text','wikipedia.org#content','wikipedia.org/page','wikipedia.org.evil.com'])
    assert.equal(requestedSite('Open Wikipedia',choice),undefined,choice);
  assert.equal(requestedSite('Summarize my remaining messages','messages.com'),undefined);
  assert.equal(requestedSite('Do not open GitHub','github.com'),undefined);
  assert.equal(requestedSite('Open this link','this.org'),undefined);
  assert.equal(requestedSite('Open wikipedia.org','wikipedia.com'),undefined);
});

test('block non-web pages, private destinations, credentials and state-changing links',()=>{
  for (const url of ['chrome://settings','chrome-extension://other/a','file:///secrets','about:blank',
    'javascript:alert(1)','data:text/plain,x','https://someone:pass@site.example/',
    'https://127.0.0.1/','http://[::1]/','http://localhost:1234/','http://printer.local/',
    'https://shop.example/checkout','https://shop.example/%2564elete','https://shop.example/addToCart',
    'https://shop.example/logout','https://shop.example/?token=secret','https://shop.example/?state=42',
    'https://shop.example/%61%40site.example','https://shop.example/file.%65xe','https://shop.example/d.zip',
    'https://chromewebstore.google.com/','https://shop.example/?action=save','https://invalid.example/%zz%20'])
    assert.equal(browseAddress(url),false,url);
  assert.equal(browseAddress('http://localhost:2345/guide','http://localhost:2345'),true);
  assert.equal(browseAddress('https://news.example/page?p=2#reviews'),true);
  assert.equal(tabOrigin('about:blank'),home);
  assert.equal(tabOrigin('chrome://newtab/'),home);
  assert.equal(tabOrigin('chrome-extension://other/index.html'),null);
  assert.equal(tabOrigin('chrome://settings/'),null);
  assert.equal(tabOrigin('https://shop.example/path'),'https://shop.example');
});

test('redirect checks bind site changes to the intended host and public destinations',()=>{
  for (const [from,to,ok] of [
    ['http://example.org','https://www.example.org/page',true],
    ['https://example.org','https://example.org/guide',true],
    ['https://example.org','http://example.org/',false],
    ['https://example.org','https://evil.example.org',false],
    ['https://example.org','https://www.example.org:7777/',false],
    ['https://example.org','https://example.org/logout',false],
    [null,'https://example.org',false],
    ['https://example.org','chrome://settings',false]
  ]) assert.equal(matchesVisit(from,to),ok,to);
});

test('click and keyboard navigation preserve links that open a new tab',()=>{
  const target='https://prices.example/map?page=2';
  const view={origin:original.origin,focused:1,controls:[{id:1,name:'Prices',role:'link',href:target,newTab:true}]};
  for (const action of [{action:'click',id:1},{action:'press',key:'Enter',id:1}]) {
    const result=policy(action,view);
    assert.equal(result.review,false);
    assert.equal(result.navigateTo,target);
    assert.equal(result.newTab,true);
  }
  const visible=modelView(view).controls[0];
  assert.equal(visible.host,'prices.example');
  assert.equal(visible.href,undefined);
  assert.equal(visible.newTab,true);
  view.controls[0].newTab=false;
  assert.equal(policy({action:'click',id:1},view,'Open Prices in another tab').newTab,true);
  view.tabs=[{tab:1},{tab:5}];
  assert.equal(policy({action:'click',id:1},view,'Open Prices in another tab',5).newTab,true);
  assert.equal(policy({action:'click',id:1},view,'Open Prices in another tab',1).newTab,false);
  assert.equal(requestsNewTab('Do not open a new tab'),false);
  assert.equal(requestsNewTab('Open this link in tab 2'),false);
  assert.equal(requestsNewTab('Open another tab'),true);
});

test('only locally verified task members are selectable and models cannot issue a close',()=>{
  const view={tabs:[{tab:1,current:true,host:'directory.example'},{tab:5,current:false,host:'guide.example',closeOnFinish:true}]};
  assert.equal(policy({action:'switchTab',tab:5},view).review,false);
  for (const action of [{action:'switchTab',tab:1},{action:'switchTab',tab:'5'},{action:'switchTab',tab:2},
    {action:'closeTab',tab:1},{action:'close_tab',tab:5},{action:'closeTab',tab:99}])
    assert.equal(policy(action,view).action,'invalid',JSON.stringify(action));
});

test('close commands use stable task numbers, distinct titles and explicit relative targets',()=>{
  for (const [prompt,numbers] of [
    ['Close this tab',[1]],['Please close the current tab.',[1]],['Can you close the original tab?',[1]],
    ['Please close the other tab',[2]],['Close the last tab',[2]],['Close the new tab',[2]],['Close that tab',[2]],
    ['Close tab 2 please',[2]],['Close the second tab',[2]],['Close tab #2',[2]],['Close the Guide tab',[2]],
    ['Close task tab two',[2]],['Close the last tab you opened',[2]],['Close all task tabs',[1,2]],
    ['Close the tab you just opened',[2]],['Close the tab titled "Trail maps"',[2]],
    ['Close the guide.example tab',[2]],['Close the directory.example tab',[1]],['Close all the tabs you opened',[2]],
    ['Please close both tabs',[1,2]],['Close tabs 1 and 2',[1,2]],['Close tab 1 and tab 2',[1,2]],
    ['Close tabs 1,2',[1,2]],['Close tab 3',[]],['Close tabs 1 and 9',[]],['Close any tab',[]]
  ]) {
    assert.ok(closeRequest(prompt)?.direct,prompt);
    assert.deepEqual(choices(prompt),numbers,prompt);
  }
  assert.deepEqual(choices('Close the other tab',tabs,2),[1]);
  assert.deepEqual(choices('Close the guide.example tab',[...tabs,extra]),[]);
  assert.deepEqual(choices('Close the other tab',[...tabs,extra]),[]);
  assert.deepEqual(choices('Close the other tabs',[...tabs,extra]),[2,5]);
  assert.deepEqual(choices('Close tab 2',[original,extra]),[]);
  assert.deepEqual(choices('Close tab 5',[original,extra]),[5]);
  assert.deepEqual(choices('Close tab 2 in this window'),[2]);
  assert.ok(closeRequest('Close browser tab 2').windowScope);
});

test('task-relative names and numbers never fall through to unrelated tabs',()=>{
  for (const prompt of ['Close task tab 2','Close all task tabs','Close the new tab','Close the tabs you opened','Close this tab']) {
    assert.equal(useWindowPositions(closeRequest(prompt),false),false,prompt);
    assert.equal(useWindowPositions(closeRequest(prompt),true),false,prompt);
  }
  assert.equal(useWindowPositions(closeRequest('Close tab 2'),false),true);
  assert.equal(useWindowPositions(closeRequest('Close tab 2'),true),false);
  assert.equal(useWindowPositions(closeRequest('Close browser tab 2'),true),true);
  assert.equal(useWindowPositions(closeRequest('Close tabs 1 and 2 in this window'),true),true);
});

test('a trailing close is distinct from a standalone instruction',()=>{
  for (const prompt of ['Open a new tab and close it','Read the guide, then close the new tab.',
    'Compare the two pages and close tab 2','Look at the map. Then close the guide tab.',
    'Check the prices and then please close the other tab when you’re done.']) {
    assert.equal(closeRequest(prompt)?.direct,false,prompt);
    assert.deepEqual(choices(prompt),[2],prompt);
  }
  for (const prompt of ['Do not close this tab','Don’t close the new tab','If it works, close the other tab',
    'Never close any tabs','Open a link without closing tabs','Explain how to close tab 2',
    'Tell me how to open a page and close the other tab','Summarize "open links and close this tab"',
    'The page says close this tab','What happens when I close this tab?','Read the page and do not close tab 2',
    'Open another page and close browser tab 2','Read both tabs','Close the dialog','Close the account'])
    assert.deepEqual(choices(prompt),[],prompt);
});

test('a direct address is opened exactly once before inference and closures wait for success',async()=>{
  const calls=[];
  let url=home;
  const session={step:0,history:[],origin:home,goal:'Open example.org and close this tab'};
  const driver={
    open:async()=>{},current:async()=>({url}),check:async()=>{},watch:()=>()=>{},
    snapshot:async()=>({origin:session.origin,title:'',text:'',controls:[],scroll:{}}),
    perform:async action=>{calls.push(action.navigateTo);url=action.navigateTo;session.origin=tabOrigin(url);},
    closeRequested:async()=>{calls.push('closed');return [1];}
  };
  const options={driver,session,tab:{url},stepLimit:5,progress:()=>{},review:()=>assert.fail('unexpected approval'),
    signal:new AbortController().signal,propose:async input=>{calls.push(input.view.origin);return {action:'finish',answer:'Done'};}};
  assert.equal((await runLive(options)).kind,'answer');
  assert.deepEqual(calls,['https://example.org/','https://example.org','closed']);
  calls.length=0;
  options.propose=async()=>({action:'handoff',reason:'Checkout'});
  assert.equal((await runLive(options)).kind,'handoff');
  assert.deepEqual(calls,[]);
});
