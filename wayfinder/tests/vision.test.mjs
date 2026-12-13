import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {visionContent,visionModel} from '../agent/vision.mjs';
import {settings,livePlan,testVision} from '../agent/model.mjs';
import {bridge,origin} from '../agent/service.mjs';
import {visualAction,visualView} from '../ui/vision-policy.mjs';
import {toViewport,outputSize,sceneKey,stableTarget,alignButton} from '../ui/vision-frame.mjs';
import {FrameChanged} from '../ui/tab-driver.mjs';
import {runLive} from '../ui/live-run.mjs';

const site='https://maps.example';
const image='data:image/jpeg;base64,/9j/AAAA';
const view={origin:site,width:1000,height:800,screenWidth:1500,screenHeight:1200,image,scene:18,
  title:'private title',text:'private text',controls:[{id:3,name:'private control'}],
  tabs:[{tab:1,current:true,host:'maps.example',opened:false,title:'private title',previousText:'private excerpt'}]};
const input={mode:'vision',goal:'Read the map',step:1,history:[],memory:'',image,view:visualView(view)};
const tap={action:'click',x:250,y:750,label:'VIEW'};
const button={role:'button',name:'private name',intent:'private attribute'};
const guard=info=>async()=>({info:{...button,...info}});
const check=(action,change={})=>visualAction(action,view,input.goal,1,guard(change));

test('vision context is a positive allowlist containing just the picture and task context',()=>{
  assert.doesNotMatch(JSON.stringify(input.view),/private|previousText|title|controls/);
  const [metadata,part]=visionContent({...input,view:{...view,...input.view,tabs:view.tabs},script:'private'});
  assert.equal(metadata.type,'text');
  assert.doesNotMatch(metadata.text,/private|previousText|title|controls|origin|script|data:image/);
  const payload=JSON.parse(metadata.text);
  assert.deepEqual(payload.image,{width:1500,height:1200});
  assert.equal(payload.tabs[0].host,'maps.example');
  assert.equal(payload.goal,input.goal);
  assert.deepEqual(part,{type:'image_url',image_url:{url:image}});
});
test('the new tab provides no picture or workspace data and ordinary tabs require a local image',()=>{
  const blank=visionContent({...input,image:undefined,view:{...view,blank:true}});
  assert.equal(JSON.parse(blank).blank,true);
  assert.doesNotMatch(blank,/private/);
  assert.throws(()=>visionContent({...input,view:{...view,blank:true}}),/new tab/);
  for (const value of ['',null,undefined,'https://news.example/a.png','data:image/png;base64,notjpeg',
    image+'*',image+'A'.repeat(2400000)]) assert.throws(()=>visionContent({...input,image:value}),/JPEG/);
  assert.throws(()=>visionContent({...input,view:{width:1601,height:300}}),/dimensions/);
  assert.throws(()=>visionContent({...input,view:{width:800,height:-1}}),/dimensions/);
});
test('click coordinates are bounded, normalized to the image and mapped to CSS pixels',()=>{
  assert.deepEqual(toViewport(tap,view),{x:250,y:600});
  assert.deepEqual(toViewport({x:1000,y:1000},view),{x:999,y:799});
  assert.deepEqual(toViewport({x:0,y:0},view),{x:0,y:0});
  for (const x of [-1,1001,NaN,0.5,Number.POSITIVE_INFINITY,null,[],{},'40',undefined])
    assert.equal(toViewport({x,y:0},view),null);
  for (const [w,h] of [[7680,4320],[1160,2100],[10000,9000],[4,100],[640,500]]) {
    const out=outputSize(w,h);
    assert.ok(Math.max(out.width,out.height)<=1600 && out.width<=w && out.height<=h);
    assert.ok(Math.abs(out.width/h-out.height*w/h/h)<.01);
  }
});
test('edge alignment uses pixels only, preserves x and ignores blanks, distant and ambiguous shapes',()=>{
  for(const ratio of [1,1.25,2]) {
    const width=240*ratio,height=180*ratio;
    const pixels=new Uint8ClampedArray(4*width*height).fill(255);
    const frame={layout:{width:240,height:180},width,height,pixels};
    function area(l,t,w,h,v) {
      for(let y=Math.round(t*ratio);y<Math.round((t+h)*ratio);y++)
        pixels.fill(v,4*(width*y+Math.round(l*ratio)),4*(width*y+Math.round((l+w)*ratio)));
    }
    const point={x:117,y:100};
    area(73,62,94,38,47);
    assert.deepEqual(alignButton(frame,point),point);
    area(102,77,34,8,241);
    const match=alignButton(frame,point);
    assert.equal(match.x,point.x);
    assert.ok(Math.abs(match.y-81)<=1);
    for (const far of [{x:117,y:107},{x:4,y:63},{x:84,y:100},{x:120,y:78}])
      assert.deepEqual(alignButton(frame,far),far);
    area(73,105,94,38,47);
    area(102,120,34,8,241);
    const gap={x:117,y:102};
    assert.deepEqual(alignButton(frame,gap),gap);
  }
});
test('a changed patch, resized viewport or scrolled page invalidates a predicted point',()=>{
  const layout={width:180,height:160,left:0,top:0,ratio:1};
  const frame={layout,width:180,height:160,pixels:new Uint8ClampedArray(4*180*160)};
  const changed=structuredClone(frame),point={x:90,y:80};
  assert.equal(stableTarget(frame,changed,point),true);
  changed.pixels.fill(200,0,4*180*30);
  assert.equal(stableTarget(frame,changed,point),true);
  assert.notEqual(sceneKey(frame),sceneKey(changed));
  changed.pixels.fill(200,4*180*70,4*180*80);
  assert.equal(stableTarget(frame,changed,point),false);
  for(const diff of [{width:175},{top:101},{ratio:2}])
    assert.equal(stableTarget(frame,{...frame,layout:{...layout,...diff}},point),false);
});
test('a visual click uses the predicted point and never follows a URL in place of clicking',async()=>{
  let target;
  const action=await visualAction(tap,view,input.goal,1,async point=>{
    target=point;
    return {info:{...button,role:'link',href:'https://guide.example/maps',newTab:true}};
  });
  assert.deepEqual(target,{x:250,y:600});
  assert.equal(action.action,'click');
  assert.equal(action.review,false);
  assert.equal(action.navigateTo,undefined);
  assert.equal(action.expectedChild,'https://guide.example/maps');
  assert.equal(action.separateLink,false);
  assert.doesNotMatch(action.label,/private/);
  const separate=await check({...tap,newTab:true},{href:site+'/guide'});
  assert.equal(separate.separateLink,true);
  assert.equal((await check({...tap,action:'hover'})).action,'hover');
  for (const item of [{id:1},{selector:'button'},{script:'code'},{x:undefined},{y:2000}]) {
    const bad=await visualAction({...tap,...item},view,input.goal,1,()=>assert.fail('Invalid point reached the guard'));
    assert.equal(bad.action,'invalid');
  }
});
test('visual targeting does not override local typing, submission or external action protections',async()=>{
  for(const item of [{name:'Pay now'},{intent:'delete-account'},{name:'Share'},{writes:true},{download:true},
    {privateForm:true},{href:site+'/checkout'},{submit:true}]) assert.equal((await check(tap,item)).action,'handoff');
  assert.equal((await check(tap,{toggle:true})).review,true);
  const type={...tap,action:'type',text:'Cedar',submit:true};
  const field={editable:true,search:true};
  assert.equal((await check(type,field)).review,true);
  assert.equal((await check(type,{...field,filled:true})).action,'handoff');
  assert.equal((await check({...type,text:'line\nbreak'},field)).action,'invalid');
  const press=await visualAction({action:'press',key:'Enter'},view,input.goal,1,async point=>{
    assert.equal(point,null);
    return {focused:true,info:{...button,...field}};
  });
  assert.ok(press.review && press.searchSubmit);
  for (const key of ['Tab','Escape','PageDown','Enter','Control']) {
    const action=await visualAction({action:'press',key},view,input.goal,1,async()=>({empty:true}));
    assert.equal(action.action,key==='Control'?'handoff':key==='Enter'?'invalid':'press');
  }
  assert.equal((await check({action:'closeTab',tab:1})).action,'invalid');
});
test('local model selection is explicit, loopback-only and bound throughout a task',async()=>{
  const config=settings({base:'http://localhost:11434',model:'chat',visionModel:' vision-1 '});
  assert.equal(visionModel(config),'vision-1');
  assert.equal(visionModel({...config,visionModel:''}),'chat');
  assert.throws(()=>settings({...config,visionModel:'a\nb'}));
  assert.throws(()=>settings({...config,base:'https://server.example/v1'}));
  for(const change of [{model:'chat'},{base:'http://127.0.0.1:7777/v1'}])
    await assert.rejects(livePlan(config,'',{...input,model:config.visionModel,base:config.base,...change}),/changed/);
  await assert.rejects(livePlan(config,'',{...input,mode:'text'}),/requires Vision/);
});
async function apiFixture(t,reply) {
  const requests=[];
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const part of req) body+=part;
    const item={path:req.url,auth:req.headers.authorization,body:JSON.parse(body)};
    requests.push(item);
    reply(res,item,requests.length);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();server.closeAllConnections();});
  const config=settings({base:'http://127.0.0.1:'+server.address().port,model:'chat',visionModel:'eyes'});
  return {requests,config,request:{...input,base:config.base,model:'eyes'}};
}
const result=answer=>JSON.stringify({choices:[{message:{content:JSON.stringify({action:'finish',answer})}}]});
test('JSON compatibility retry retains the image, authentication and selected vision model',async t=>{
  const {requests,config,request}=await apiFixture(t,(res,item,n)=>{
    if (n===1) {res.writeHead(422);res.end();} else res.end(result('Seen'));
  });
  const out=await livePlan(config,'sample-key',request);
  assert.equal(out.action.answer,'Seen');
  assert.equal(requests.length,2);
  assert.deepEqual(requests[0].body.response_format,{type:'json_object'});
  assert.equal(requests[1].body.response_format,undefined);
  for (const {body,path,auth} of requests) {
    assert.equal(path,'/v1/chat/completions');
    assert.equal(auth,'Bearer sample-key');
    assert.equal(body.model,'eyes');
    assert.deepEqual(body.messages[1].content,visionContent(request));
  }
});
test('an image rejection is never retried as a text-only request',async t=>{
  const {requests,config,request}=await apiFixture(t,res=>{res.writeHead(400);res.end();});
  await assert.rejects(livePlan(config,'',request),/rejected the image/);
  assert.equal(requests.length,2);
  assert.ok(requests.every(r=>r.body.messages[1].content[1].image_url.url===image));
});
test('settings image test uses the vision override and never tells the model the answer',async t=>{
  const {requests,config}=await apiFixture(t,res=>res.end(result('8217')));
  assert.deepEqual(await testVision(config,'',image),{digits:'8217'});
  assert.equal(requests[0].body.model,'eyes');
  assert.doesNotMatch(JSON.stringify(requests[0]),/8217/);
});
test('the authenticated bridge permits larger vision requests only for image operations',async t=>{
  const {config,request,requests}=await apiFixture(t,res=>res.end(result('Done')));
  const {server,port,token}=await bridge({store:{config},key:''});
  t.after(()=>{server.close();server.closeAllConnections();});
  const post=(payload,auth=token)=>fetch('http://127.0.0.1:'+port+'/v1/agent',{
    method:'POST',headers:{origin,'Content-Type':'application/json','X-Wayfinder':auth},body:JSON.stringify(payload)});
  const large=image+'A'.repeat(90000);
  const data={op:'live',input:{...request,image:large}};
  assert.equal((await post(data,'wrong')).status,403);
  assert.equal((await post({op:'connection',extra:large})).status,400);
  assert.equal((await post({op:'live',input:{...data.input,mode:'text'}})).status,400);
  assert.equal((await post(data)).status,200);
  assert.equal(requests.length,1);
  assert.equal(requests[0].body.messages[1].content[1].image_url.url.length,large.length);
});
test('automatic visual retry takes a fresh picture and never repeats a delivered click',async()=>{
  let frames=0,attempts=0;
  const sent=[],plans=[];
  const driver={open:async()=>{},current:async()=>({url:site}),check:async()=>{},watch:()=>()=>{},
    snapshot:async()=>({...view,image:image+'A'.repeat(4*(++frames))}),visionTarget:guard(button),
    perform:async a=>{if(!attempts++) throw new FrameChanged(); sent.push(a);}};
  const session={origin:site,mode:'vision',goal:input.goal,history:[],step:0};
  const output=await runLive({driver,stepLimit:5,session,tab:{url:site},progress:()=>{},
    propose:async data=>{plans.push(data);return plans.length===3?{action:'finish',answer:'Done'}:tap;},
    signal:new AbortController().signal,review:()=>assert.fail('Unexpected review')});
  assert.deepEqual(output,{kind:'answer',message:'Done'});
  assert.equal(sent.length,1);
  assert.equal(new Set(plans.map(p=>p.image)).size,3);
  assert.match(plans[1].history[0],/No input was sent/);
  assert.doesNotMatch(JSON.stringify(plans),/private/);
});
