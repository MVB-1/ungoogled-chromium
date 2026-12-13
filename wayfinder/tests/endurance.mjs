// Real time, no internet: run a monitor across two scheduled checks and a runner restart.
import { strict as assert } from 'node:assert';
import { join,resolve } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { Runner } from '../agent/runner.mjs';
import { Store } from '../agent/store.mjs';
import { Reader } from '../agent/reader.mjs';

const build=resolve(import.meta.dirname,'../../build');
const data=mkdtempSync(join(build,'watch-test-'));
const file=join(data,'test.sqlite');
let checks=0, summaries=0;
const options={
  download:async url=>({url,html:'<title>Timetable</title><main>Departures at '+(++checks<3?'3 pm':'5 pm')+'.</main>'}),
  planner:async (_config,_key,t)=>{
    summaries++;
    assert.equal(t.change.removed,'Departures at 3 pm.');
    assert.equal(t.change.added,'Departures at 5 pm.');
    return {action:'finish',answer:'The new departure is at 5 pm [1].'};
  }
};
const start=()=>{
  const store=new Store(file);
  store.configure({model:'fixture'});
  const reader=new Reader(join(build,'Wayfinder/Engine/chrome.exe'),join(data,'Reader'));
  const runner=new Runner(store,reader,options);
  runner.start();
  return runner;
};
let runner=start();
const id=runner.create({goal:'Monitor this page',urls:['https://timetable.example/'],watch:1,limit:5});
const startTime=Date.now();
let restarted=false;
try {
  while(Date.now()-startTime<170000) {
    const t=runner.store.tasks.get(id);
    if (t.state==='complete') break;
    if (t.state==='waiting' && !restarted) {
      const expected=t.next;
      runner.stop();
      runner.store.close();
      await delay(3000);
      runner=start();
      restarted=true;
      assert.equal(runner.store.tasks.get(id).next,expected);
      console.log('Recovered the original wake time after shutdown.');
    }
    await delay(500);
  }
  const t=runner.store.tasks.get(id);
  console.log(t.events);
  assert.equal(t.state,'complete');
  assert.equal(t.steps,4);
  assert.equal(checks,3);
  assert.equal(summaries,1);
  assert.ok(restarted);
  assert.ok(Date.now()-startTime>=120000);
  console.log('Two scheduled checks and one summary in '+(Date.now()-startTime)+' ms.');
} finally { runner.stop();runner.store.close(); }
