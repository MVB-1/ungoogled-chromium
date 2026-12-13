import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Blocked,Retry,publicURL,publicAddress,readPage,searchURL } from '../agent/web.mjs';
import { parseAction,plan,settings,listModels,context } from '../agent/model.mjs';
import { Runner,citationWarnings } from '../agent/runner.mjs';
import { Store } from '../agent/store.mjs';
import { dispatch,bridge,origin } from '../agent/service.mjs';

const sample = 'https://news.example/';
const results = {action:'finish',answer:'Finished locally.'};
test('review hints flag missing, invalid or unrelated references',()=>{
  const pages=[{id:1,title:'Example domain',text:'For documentation purposes only.'}];
  assert.deepEqual(citationWarnings('Useful for documentation purposes [1].',pages),[]);
  assert.match(citationWarnings('Uncited text.',pages)[0],/No numbered/);
  assert.match(citationWarnings('Incorrect source [9].',pages)[0],/does not match/);
  assert.match(citationWarnings('Chromium provides safer faster stable browser experiences [1].',pages)[0],/No words/);
});
function setup(testContext,actions=[],options={}) {
  const store = new Store(':memory:');
  store.configure(settings({base:'http://localhost:1234',model:'test-model'}));
  const downloads=[];
  const reader={parse:async data=>({title:data.url,text:'Sample: '+data.url,url:data.url,links:[{label:'Follow',url:sample+'2'}]}),close(){}};
  const runner=new Runner(store,reader,{
    planner:async()=>actions.shift() || results,
    download:async url=>{downloads.push(url);return {url};}, ...options
  });
  testContext.after(()=>{runner.stop();store.close();});
  const create=input=>runner.create({goal:'Research',...input});
  const current=id=>store.tasks.get(id);
  async function tick(id) {current(id).next=0;await runner.tick();return current(id);}
  return {store,runner,downloads,create,current,tick};
}
test('only loopback model endpoints, never userinfo, query strings or fragments',()=>{
  for(const bad of ['https://server.example/v1','http://127.0.0.1.example','http://user:password@localhost/',
    'file:///C:/file','http://localhost/v1?key=secret','http://localhost/v1#key','http://localhost@evil.example']) {
    assert.throws(()=>settings({base:bad}),Blocked);
  }
  assert.equal(settings({base:'http://localhost:11434/v1/chat/completions'}).base,'http://127.0.0.1:11434/v1');
  assert.equal(settings({base:'http://[::1]:8080'}).base,'http://[::1]:8080/v1');
  assert.equal(settings({base:'http://127.0.0.1:1234/'}).base,'http://127.0.0.1:1234/v1');
});
test('public link policy rejects credentials, local hosts and sensitive actions',()=>{
  const bad=['javascript:alert(1)','data:text/plain,x','https://admin:pw@news.example','http://news.example',
    'https://localhost/','https://a.local/','https://[::ffff:7f00:1]/','https://127.0.0.1/',
    'https://2130706433/','https://news.example:8080/',sample+'checkout',sample+'?action=save',
    sample+'%2564elete',sample+'#a\n',sample+'?token=123',sample+'log-out/'];
  for(const url of bad) assert.throws(()=>publicURL(url),Blocked,url);
  assert.equal(publicURL(sample+'docs#x'),sample+'docs');
  for(const bad of ['10.0.1.1','127.1.2.3','::1','172.31.0.1','192.168.1.1','100.64.1.3',
    '169.254.169.254','224.0.0.2','255.255.255.255','0.0.0.0','192.0.2.1'])assert.equal(publicAddress(bad),false);
  assert.ok(publicAddress('93.184.216.34'));
});
test('DNS pinning and redirects revalidate the destination before another request',async()=>{
  const hits=[];
  const options={resolve:async host=>({address:host==='news.example'?'93.184.216.34':'127.0.0.1'}),
    download:async (url,ip)=>{hits.push(ip);return {redirect:'https://other.example/'};}};
  await assert.rejects(readPage(sample,new AbortController().signal,options),Blocked);
  assert.deepEqual(hits,['93.184.216.34']);
  await assert.rejects(readPage(sample,new AbortController().signal,{...options,download:async()=>({redirect:'/confirm'})}),Blocked);
});
test('model output parser handles fenced JSON and rejects prose or malformed data',()=>{
  assert.deepEqual(parseAction('<think>skip</think>'+JSON.stringify(results)),results);
  assert.deepEqual(parseAction('~~~json\n'+JSON.stringify(results)+'\n~~~'),results);
  for(const value of ['{}','[]','not a command',null,'{"action":[]}']) assert.throws(()=>parseAction(value),Retry);
});
test('model requests handle JSON mode rejection, bearer keys and local redirect prevention',async t=>{
  const {create,current}=setup(t);
  const task=current(create());
  let mode=0;
  const server=createServer(async(req,res)=>{
    assert.equal(req.headers.authorization,'Bearer LOCAL');
    if (req.url==='/v1/models') return res.end('{"data":[{"id":"local"}]}');
    if (req.url==='/redirect/models') {res.writeHead(302,{Location:'/v1/models'});res.end();return;}
    let input='';
    for await(const c of req) input+=c;
    const parsed=JSON.parse(input);
    mode++;
    if (parsed.response_format) {res.writeHead(400);res.end();return;}
    assert.equal(parsed.stream,false);
    assert.equal(parsed.model,'local');
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(results)}}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();server.closeAllConnections();});
  const base='http://127.0.0.1:'+server.address().port;
  const config={base:base+'/v1',model:'local'};
  assert.deepEqual(await listModels(config,'LOCAL'),['local']);
  assert.deepEqual(await plan(config,'LOCAL',task),results);
  assert.equal(mode,2);
  await assert.rejects(listModels({base:base+'/redirect'},'LOCAL'),Retry);
});
test('a public starting page in the task opens without a second approval step',async t=>{
  const {create,tick,downloads,current}=setup(t);
  const id=create({goal:'Open news.example and summarize it'});
  assert.deepEqual(current(id).seeds,[sample]);
  await tick(id);
  assert.deepEqual(downloads,[sample]);
  assert.equal((await tick(id)).state,'complete');
});
test('research can open a named homepage, never a model-generated path or an unrelated host',async t=>{
  const {create,tick,downloads}=setup(t,[{action:'open',site:'wikipedia.org'}]);
  const id=create({goal:'Research rivers on Wikipedia'});
  await tick(id);await tick(id);
  assert.deepEqual(downloads,['https://wikipedia.org/']);
  assert.equal((await tick(id)).state,'complete');
  for (const site of ['https://wikipedia.org/?q=private','https://unrelated.org/','https://localhost/']) {
    const blocked=setup(t,[{action:'open',site}]);
    const task=blocked.create({goal:'Use Wikipedia'});
    await blocked.tick(task);await blocked.tick(task);
    assert.deepEqual(blocked.downloads,[]);
  }
});
test('only the observed link number is followed, even if the model supplies an arbitrary URL',async t=>{
  const {create,tick,downloads}=setup(t,[{action:'follow',link:1,url:'https://untrusted.example/private',memory:'fact [1]'}]);
  const id=create({urls:[sample]});
  await tick(id);await tick(id);await tick(id);
  const final=await tick(id);
  assert.deepEqual(downloads,[sample,sample+'2']);
  assert.equal(final.state,'complete');
  assert.equal(final.sources.length,2);
  assert.equal(context(final).memory,'fact [1]');
});
test('posting, payment, script and unsupported actions have no execution primitive',async t=>{
  for (const action of ['post','pay','click','purchase','script','fetch','navigate','upload','submit']) {
    const {create,tick,downloads,runner}=setup(t,[{action,url:sample}]);
    const id=create();
    const paused=await tick(id);
    assert.equal(paused.state,'review');
    assert.deepEqual(downloads,[]);
    assert.throws(()=>runner.control({id,command:'approve',reviewId:paused.review.id}),Blocked);
  }
});
test('search is never transmitted until that precise pending review is approved',async t=>{
  const {create,tick,downloads,runner}=setup(t,[{action:'search',query:'red & blue'}]);
  const id=create();
  const paused=await tick(id);
  assert.equal(paused.review.query,'red & blue');
  await tick(id);
  assert.deepEqual(downloads,[]);
  assert.throws(()=>runner.control({id,command:'approve',reviewId:'stale'}),Blocked);
  const approval={id,command:'approve',reviewId:paused.review.id};
  runner.control(approval);
  assert.throws(()=>runner.control(approval),Blocked);
  await tick(id);
  assert.deepEqual(downloads,[searchURL('red & blue')]);
});
test('a failed one-time search requires fresh approval, even after a paused in-flight request',async t=>{
  let requests=0;
  const {promise,resolve}=Promise.withResolvers();
  const {runner,create,current,tick}=setup(t,[],{download:async url=>{
    requests++;
    if (requests===1) await promise;
    throw new Retry('Network down');
  }});
  const id=create({query:'price & purchase information'});
  const first=runner.tick();
  assert.equal(requests,1);
  assert.equal(current(id).pending.length,0);
  assert.equal(current(id).inFlightSearch,'price & purchase information');
  runner.control({id,command:'pause'});
  resolve();
  await first;
  runner.control({id,command:'resume'});
  const resumed=await tick(id);
  assert.equal(resumed.state,'review');
  assert.equal(requests,1);
  runner.control({id,command:'approve',reviewId:resumed.review.id});
  const failed=await tick(id);
  assert.equal(failed.state,'review');
  assert.equal(requests,2);
  await tick(id);
  assert.equal(requests,2);
});
test('decline a search, review an external step and continue with a local note',async t=>{
  const {create,tick,downloads,runner}=setup(t,[{action:'search',query:'private'}, {action:'handoff',answer:'Local draft',reason:'Handle delivery yourself.'}]);
  const id=create();
  const a=await tick(id);
  runner.control({id,command:'decline',reviewId:a.review.id});
  const b=await tick(id);
  assert.equal(b.answer,'Local draft');
  runner.control({id,command:'respond',reviewId:b.review.id,note:'End the task here.'});
  assert.equal((await tick(id)).state,'complete');
  assert.deepEqual(downloads,[]);
});
test('pause and cancellation discard stale responses even if the provider ignores abort',async t=>{
  for (const command of ['pause','cancel']) {
    const {promise,resolve}=Promise.withResolvers();
    const {runner,create,current}=setup(t,[],{planner:()=>promise});
    const id=create();
    const pending=runner.tick();
    assert.equal(current(id).state,'running');
    runner.control({id,command});
    resolve(results);
    await pending;
    assert.equal(current(id).state,command==='pause'?'paused':'cancelled');
    assert.equal(current(id).answer,'');
    runner.control({id,command:'remove'});
    assert.equal(current(id),undefined);
  }
});
test('deadlines also abort work already in flight',async t=>{
  const {promise,resolve}=Promise.withResolvers();
  const {create,current,runner}=setup(t,[],{planner:()=>promise});
  const id=create();
  const pending=runner.tick();
  current(id).deadline=Date.now()-1;
  await runner.tick();
  resolve(results);
  await pending;
  assert.equal(current(id).state,'limited');
  assert.equal(current(id).answer,'');
});
test('capped retry with exponential delays, limits and explicit resume',async t=>{
  const {runner,create,tick}=setup(t,[],{planner:async()=>{throw new Retry('timeout');}});
  const id=create({limit:5});
  for(let i=0;i<4;i++) {
    const before=Date.now();
    const task=await tick(id);
    assert.equal(task.state,'retrying');
    assert.ok(task.next>=before+5000*2**i);
  }
  assert.equal((await tick(id)).state,'failed');
  runner.control({id,command:'resume'});
  assert.equal((await tick(id)).state,'limited');
  runner.control({id,command:'resume'});
  runner.planner=async()=>results;
  assert.equal((await tick(id)).state,'complete');
});
test('waiting task never starves an independent queued job',async t=>{
  const {create,tick,runner,current}=setup(t,[{action:'wait',minutes:20}]);
  const id=create({urls:[sample]});
  await tick(id);
  assert.equal((await tick(id)).state,'waiting');
  const other=create();
  await runner.tick();
  assert.equal(current(other).state,'complete');
  assert.equal(current(id).state,'waiting');
});
test('monitoring waits on identical text and captures changes without consulting the model early',async t=>{
  const {runner,create,tick}=setup(t);
  let text='Before';
  runner.reader.parse=async ({url})=>({url,title:'News',text,links:[]});
  const id=create({watch:10,urls:[sample]});
  assert.equal((await tick(id)).state,'waiting');
  assert.equal((await tick(id)).state,'waiting');
  text='After';
  const changed=await tick(id);
  assert.equal(changed.change.removed,'Before');
  assert.equal(changed.change.added,'After');
  assert.equal(changed.sources.length,1);
  assert.equal((await tick(id)).state,'complete');
});
test('SQLite restart preserves pending, paused, cancelled and review states, but never an API key',async()=>{
  const file=join(mkdtempSync(join(tmpdir(),'wayfinder-')),'state.db');
  const store=new Store(file);
  const runner=new Runner(store,{close(){}},{planner:async()=>({action:'search',query:'review me'})});
  await dispatch(runner,{op:'configure',config:{base:'http://localhost:1234',model:'m'},key:'not-on-disk'});
  const review=runner.create({goal:'Check a source'});
  await runner.tick();
  const id=runner.create({goal:'Running',urls:[sample]});
  const paused=runner.create({goal:'Paused'});
  const cancelled=runner.create({goal:'Cancelled'});
  runner.control({id:paused,command:'pause'});
  runner.control({id:cancelled,command:'cancel'});
  store.save({...store.tasks.get(id),state:'running'});
  assert.doesNotMatch(JSON.stringify(store.db.prepare('SELECT * FROM state').all()),/not-on-disk/);
  store.close();
  const again=new Store(file);
  const recovered=new Runner(again,{close(){}});
  assert.equal(recovered.key,'');
  assert.equal(again.tasks.get(id).state,'queued');
  assert.deepEqual(again.tasks.get(id).pending,[sample]);
  assert.equal(again.tasks.get(review).state,'review');
  assert.equal(again.tasks.get(paused).state,'paused');
  assert.equal(again.tasks.get(cancelled).state,'cancelled');
  again.close();
});
test('extension bridge checks exact origin, capability, method and content type',async t=>{
  const {runner}=setup(t);
  const {server,token,port}=await bridge(runner);
  t.after(()=>{server.close();server.closeAllConnections();});
  const url='http://127.0.0.1:'+port+'/v1/agent';
  const headers={origin,'x-wayfinder':token,'content-type':'application/json'};
  const invoke=overrides=>fetch(url,{method:'POST',body:'{"op":"status"}',headers:{...headers,...overrides}});
  assert.equal((await invoke()).status,200);
  for (const invalid of [{origin:'https://news.example'}, {origin:'null'}, {'x-wayfinder':'wrong'}, {'content-type':'text/plain'}])
    assert.equal((await invoke(invalid)).status,403);
  assert.equal((await fetch(url,{headers})).status,403);
});
