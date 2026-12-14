'use strict';
const channel='ai-chess-arena-v2';
function arenaUrl(raw){try{const u=new URL(raw);return u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)&&u.port==='8765'&&u.pathname==='/';}catch(_){return false;}}
function targetUrl(raw,player){
  const u=new URL(raw);
  const host=player==='ChatGPT'?'chatgpt.com':player==='Gemini'?'gemini.google.com':'';
  if(!host||u.protocol!=='https:'||u.hostname!==host||u.username||u.password)throw Error('Invalid chat URL.');
  if(player==='ChatGPT'&&!/^\/(?:g\/[^/]+\/)?c\/[^/]+\/?$/.test(u.pathname))throw Error('Save the existing ChatGPT conversation URL (chatgpt.com/c/…).');
  if(player==='Gemini'&&!/^\/(?:u\/\d+\/)?app\/[^/]+\/?$/.test(u.pathname))throw Error('Save the existing Gemini conversation URL (gemini.google.com/app/…).');
  u.hash='';u.search='';return u.href;
}
function canonical(raw){try{const u=new URL(raw);u.hash='';u.search='';return u.href.replace(/\/$/,'');}catch(_){return '';}}
async function listChats(){
  const tabs=await chrome.tabs.query({});
  const choices=[];
  for(const tab of tabs){
    for(const player of ['ChatGPT','Gemini']){
      try{
        const url=targetUrl(tab.url,player);
        if(!choices.some(c=>c.player===player&&canonical(c.url)===canonical(url)))
          choices.push({player,url});
      }catch(_){}
    }
  }
  return choices;
}
async function returnToArena(){
  const {arenaTab}=await chrome.storage.session.get('arenaTab');
  let tab;
  if(arenaTab!==undefined){try{const t=await chrome.tabs.get(arenaTab);if(arenaUrl(t.url))tab=t;}catch(_){}}
  if(!tab)tab=(await chrome.tabs.query({})).find(t=>arenaUrl(t.url));
  if(!tab)tab=await chrome.tabs.create({url:'http://127.0.0.1:8765/'});
  await chrome.windows.update(tab.windowId,{focused:true});
  await chrome.tabs.update(tab.id,{active:true});
}
chrome.action.onClicked.addListener(()=>returnToArena().catch(console.error));
chrome.commands.onCommand.addListener(name=>{if(name==='return-to-arena')returnToArena().catch(console.error);});
function fillComposer(prompt,player){
  // This function runs on the selected tab. It examines only composer elements,
  // never assistant messages or conversation contents. It never presses Send.
  const selectors=player==='ChatGPT'?['#prompt-textarea','textarea[data-id="root"]']:['rich-textarea [contenteditable="true"]','.ql-editor[contenteditable="true"]','textarea[aria-label*="prompt" i]'];
  const visible=e=>e&&e.getClientRects().length>0&&!e.disabled&&e.getAttribute('aria-disabled')!=='true';
  const el=selectors.flatMap(s=>Array.from(document.querySelectorAll(s))).find(visible);
  if(!el)return {status:'wait'};
  const draft=el instanceof HTMLTextAreaElement||el instanceof HTMLInputElement?el.value:el.textContent;
  if(draft.trim())return {status:'draft',reason:'Composer already contains text; your draft was not changed.'};
  el.focus();
  if(el instanceof HTMLTextAreaElement||el instanceof HTMLInputElement){
    const prototype=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype,'value').set.call(el,prompt);
    el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:prompt}));
  }else{
    const selection=window.getSelection(),range=document.createRange();
    range.selectNodeContents(el);selection.removeAllRanges();selection.addRange(range);
    if(!document.execCommand('insertText',false,prompt)){
      return {status:'failed',reason:'Composer rejected draft insertion.'};
    }
  }
  const actual=el instanceof HTMLTextAreaElement||el instanceof HTMLInputElement?el.value:el.innerText;
  if(actual.trim()!==prompt.trim())return {status:'failed',reason:'Could not verify the draft. Check the chat before sending.'};
  return {status:'filled'};
}
async function prepare(payload,sender){
  if(!payload||typeof payload.prompt!=='string'||payload.prompt.length>12000||!payload.prompt.startsWith('You are '+payload.player+', playing ')||!payload.prompt.includes('Response format:'))throw Error('Invalid arena prompt.');
  const url=targetUrl(payload.url,payload.player);
  await chrome.storage.session.set({arenaTab:sender.tab.id});
  let tab=(await chrome.tabs.query({})).find(t=>canonical(t.url)===canonical(url));
  if(!tab)tab=await chrome.tabs.create({url,active:true});
  await chrome.windows.update(tab.windowId,{focused:true});
  await chrome.tabs.update(tab.id,{active:true});
  let lastError='';
  for(let i=0;i<24;i++){
    const current=await chrome.tabs.get(tab.id);
    if(current.status==='complete'&&canonical(current.url)===canonical(url)){
      try{
        const [result]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:fillComposer,args:[payload.prompt,payload.player]});
        if(result.result?.status==='filled')return {filled:true};
        if(['draft','failed'].includes(result.result?.status))return {filled:false,reason:result.result.reason};
      }catch(error){lastError=String(error.message||error);}
    }
    await new Promise(r=>setTimeout(r,500));
  }
  return {filled:false,reason:lastError?'Chrome could not access the composer: '+lastError:'No ready composer found in the selected conversation. Check that the chat is fully loaded and signed in.'};
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.channel!==channel||!sender.tab||sender.frameId!==0||!arenaUrl(sender.url))return false;
  if(message.action==='ping'){respond({ok:true,result:{version:3}});return false;}
  if(message.action==='listChats'){listChats().then(result=>respond({ok:true,result}),error=>respond({ok:false,error:error.message}));return true;}
  if(message.action!=='prepare')return false;
  prepare(message.payload,sender).then(result=>respond({ok:true,result}),error=>respond({ok:false,error:error.message}));
  return true;
});
