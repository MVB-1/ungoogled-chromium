import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { boot, flags } from './service.mjs';

const root = resolve(import.meta.dirname, '..');
const data = join(process.env.LOCALAPPDATA,'Wayfinder');
const status = name=>console.log(name);
const app = await boot(root,data,status);
const native = existsSync(join(root,'Engine','wayfinder.native'));
function open() {
  const proc = spawn(app.binary,flags(data,native), {stdio:'ignore',detached:true,windowsHide:false});
  proc.on('error',()=>status('launch-error'));
  proc.unref();
}
let stopping = false;
function shutdown(code=0) {
  if (stopping) return;
  stopping=true;
  app.stop();
  setTimeout(()=>process.exit(code),300);
}
app.runner.fatal = ()=>shutdown(1);
const input = createInterface({input:process.stdin});
input.on('line',line=>{
  if (line==='open') open();
  if (line==='stop') shutdown();
});
input.on('close',()=>shutdown());
status('ready');
if (!process.argv.includes('--recover')) open();
