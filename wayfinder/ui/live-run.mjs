import {modelView,policy} from './live-policy.mjs';
import {Interrupt,FrameChanged,delay} from './tab-driver.mjs';
import {visualAction,visualView} from './vision-policy.mjs';
import {tabOrigin,firstRequest,sitesInGoal} from './sites.mjs';

// Only retry a model decision. Never repeat an input whose outcome is uncertain.
async function decision(propose,input,signal,driver,progress) {
  for (let attempt=0;;attempt++) {
    try {return await propose(input,signal);}
    catch (error) {
      signal.throwIfAborted();
      if (!error.retryable || attempt>=3) throw error;
      const seconds=5*2**attempt;
      progress('retry','Retrying the local model in '+seconds+' seconds');
      await delay(seconds*1000,signal);
      await driver.check();
      progress('think','Choosing the next step');
    }
  }
}

export async function runLive({driver,tab,stepLimit,base,model,session,propose,review,progress,signal}) {
  let invalid=0, repeat='', repeats=0, lastQuery, duplicate=0, changed=0;
  const vision=session.mode==='vision';
  await driver.open(tab.url);
  for (let step=0;step<stepLimit;step++) {
    signal.throwIfAborted();
    const current=await driver.current();
    if (tabOrigin(current.url)!==session.origin)
      throw new Interrupt('The tab changed outside the planned navigation.');
    progress('observe',vision?'Capturing this tab':'Reading the visible page');
    const view=await driver.snapshot();
    if (view.origin!==session.origin) throw new Interrupt('The site changed. Check this tab before continuing.');
    const stopWatching=driver.watch();
    let a;
    try {
      progress('think',vision && view.image?'Looking at the screenshot':'Choosing the next step');
      const input={base,model,goal:session.goal,step:++session.step,view:vision?visualView(view):modelView(view),
        memory:session.memory,history:session.history.slice(-12)};
      if (vision) {input.mode='vision';input.image=view.image;}
      const initial=session.step===1 && firstRequest(session.goal);
      input.view.requestedSites=sitesInGoal(session.goal).map((url,i)=>({site:i+1,host:new URL(url).host}));
      const proposed=initial && initial!==current.url?{action:'open',site:initial}:
        await decision(propose,input,signal,driver,progress);
      signal.throwIfAborted();
      await driver.check();
      a=vision?await visualAction(proposed,view,session.goal,session.startCounter,p=>driver.visionTarget(p,proposed.action==='click')):
        policy(proposed,view,session.goal,session.startCounter);
      if (a.navigateTo===current.url && a.navigateTo && !a.newTab)
        a={action:'invalid',reason:'Already on the requested page. Read it or choose a different action.'};
      if (a.action==='invalid') {
        if (++invalid>=3) throw new Interrupt(vision?'The model could not choose a valid image action. Check vision in Model settings.':
          'The model did not choose a valid control. Try a more specific instruction.');
        session.history.push('Rejected. '+a.reason);
        continue;
      }
      invalid=0;
      if (a.action==='handoff') return {kind:'handoff',message:a.reason};
      if (a.action==='finish') {
        stopWatching();
        const closed=await driver.closeRequested?.();
        if (closed?.length) progress('done','Closed '+(closed.length===1?'tab ':'tabs ')+closed.join(', '));
        if (closed && !closed.length) return {kind:'answer',message:a.answer+'\n\nI couldn’t match the requested tabs, so I left them open.'};
        return {kind:'answer',message:a.answer};
      }
      const control=view.controls.find(c=>c.id===a.id);
      const searchSubmit=a.searchSubmit || (a.action==='type' && a.submit) || (control?.search &&
        ((a.action==='press' && a.key==='Enter') ||
         (a.action==='click' && (control.submit || (control.inForm && control.role==='button')))));
      // A combined type + Enter followed by Enter or a click on Search is
      // still the same submission, even after the page visibly changes.
      if (searchSubmit && session.searchSent && (a.action!=='type' || a.text===lastQuery)) {
        if (++duplicate>1) throw new Interrupt('This search was already submitted. I stopped before sending it again.');
        session.history.push('Search already submitted. Do not press Enter or click Search again. Read the results, wait, or finish.');
        continue;
      }
      const fingerprint=vision?[a.action,a.position,a.key,a.direction,a.tab,a.navigateTo,view.scene,view.tabs?.find(t=>t.current)?.tab].join('|'):
        [a.label,view.title,view.text.slice(0,1200),view.focused,view.scrollTop,view.scroll.above,view.scroll.below].join('|');
      if (fingerprint===repeat && a.action!=='wait') {
        if (++repeats>=2 || a.review) throw new Interrupt('The same step was requested again without a visible change. Check the page.');
        session.history.push('The previous action did not visibly change the page. Choose a different action or finish.');
        continue;
      }
      repeat=fingerprint;
      repeats=0;
      if (a.review) {
        progress('review','Waiting for you');
        const decision=await review(a,session.origin,signal);
        signal.throwIfAborted();
        if (!decision) return {kind:'handoff',message:'Declined. I left this step to you.'};
      }
      await driver.check();
      if (a.action==='type') {
        lastQuery=a.text;
        session.searchSent=false;
        duplicate=0;
      }
      if (searchSubmit) session.searchSent=true;
      if (typeof proposed.memory==='string') session.memory=proposed.memory.slice(0,1600);
    } catch (error) {
      if (!(error instanceof FrameChanged) || ++changed>2) throw error;
      repeat='';
      session.history.push('The viewport changed. No input was sent. Use the fresh screenshot.');
      continue;
    } finally { stopWatching(); }
    signal.throwIfAborted();
    progress('input',a.label);
    try {await driver.perform(a,view);}
    catch (error) {
      if (!(error instanceof FrameChanged) || a.review || ++changed>2) throw error;
      repeat='';
      session.history.push('The target moved. No input was sent. Use the fresh screenshot.');
      continue;
    }
    changed=0;
    session.history.push('Input delivered: '+a.label+(session.searchSent?' (Search submitted. Read the results. Do not submit it again.)':''));
    session.history=session.history.slice(-12);
    progress('done',a.label);
  }
  throw new Interrupt('Reached the live step limit. Resume for another set of steps.');
}
