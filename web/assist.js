'use strict';
// Explicitly user-controlled: never read a chat response, never submit a prompt.
let extensionReady=false, preparing=false;
function turnFeedback(text,error=false){const node=$('turnFeedback');node.textContent=text;node.classList.toggle('error',error);}

const bridgePending=new Map();
const bridgeChannel='ai-chess-arena-v2';
function bridgeCall(action,payload={},timeout=20000){
  const id=crypto.randomUUID();
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{bridgePending.delete(id);reject(Error('Extension did not respond. Reload it and refresh the arena.'));},timeout);
    bridgePending.set(id,{resolve,reject,timer});
    window.postMessage({channel:bridgeChannel,direction:'request',id,action,payload},location.origin);
  });
}
window.addEventListener('message',event=>{
  if(event.source!==window||event.origin!==location.origin)return;
  const data=event.data;
  if(data?.channel!==bridgeChannel||data.direction!=='response')return;
  const pending=bridgePending.get(data.id);if(!pending)return;
  clearTimeout(pending.timer);bridgePending.delete(data.id);
  if(data.ok)pending.resolve(data.result);else pending.reject(Error(data.error||'Extension error'));
});
async function detectExtension(){
  try{const r=await bridgeCall('ping',{},900);extensionReady=r?.version===4;}catch(_){extensionReady=false;}
  renderAssist();
}
function renderAssist(){
  if(!$('prepare'))return;
  const can=!!state&&!archive&&state.result==='*'&&!busy&&!preparing;
  $('prepare').disabled=!can;
  $('prepare').textContent=preparing?'Preparing…':'Prepare next turn ↗';
  $('importMove').disabled=!can||!state?.running;
  $('extensionStatus').textContent=extensionReady?'Extension connected · user-confirmed send and copy':'Extension not connected or needs reload · manual fallback available';
  $('extensionStatus').classList.toggle('connected',extensionReady);
}
function conversationUrl(raw,player){
  const host=player==='ChatGPT'?'chatgpt.com':'gemini.google.com';
  const u=new URL(validLink(raw,host));
  const ok=player==='ChatGPT'?/^\/(?:g\/[^/]+\/)?c\/[^/]+\/?$/.test(u.pathname):/^\/(?:u\/\d+\/)?app\/[^/]+\/?$/.test(u.pathname);
  if(!ok)throw Error('Select an existing '+player+' conversation, not its home page. Open both chats and use Find open AI chats.');
  u.hash='';u.search='';return u.href;
}
$('findChats').onclick=async()=>{
  const box=$('foundChats');box.replaceChildren();
  turnFeedback('Looking for open AI conversation tabs…');
  try{
    const choices=await bridgeCall('listChats',{},5000);
    if(!choices.length){turnFeedback('No existing conversations found. Open a conversation in each AI first.',true);return;}
    for(const choice of choices){
      const button=document.createElement('button');button.className='chat-choice';
      button.textContent='Use '+choice.player+' · '+new URL(choice.url).pathname;
      button.onclick=()=>{
        const chat=choice.player==='ChatGPT';
        const url=conversationUrl(choice.url,choice.player);
        $(chat?'chatUrl':'gemUrl').value=url;
        localStorage.setItem(chat?'arena.chat':'arena.gem',url);
        turnFeedback(choice.player+' conversation selected and saved.');
      };
      box.append(button);
    }
    turnFeedback('Select one existing conversation for each AI below.');
  }catch(e){turnFeedback(e.message,true);}
};
async function prepareTurn(){
  if(!state||archive||state.result!=='*'||busy||preparing)return;
  const turn={id:state.id,ply:state.moves.length+1,prompt:state.prompt,player:state.player};
  turnFeedback('Preparing '+turn.player+'…');
  if(!extensionReady){
    turnFeedback('Extension unavailable. Reload it in chrome://extensions, refresh this page, or use Start turn & copy.',true);
    return;
  }
  let url;
  try{url=conversationUrl($(turn.player==='ChatGPT'?'chatUrl':'gemUrl').value,turn.player);}
  catch(e){$('chatSetup').open=true;turnFeedback(e.message,true);return;}
  preparing=true;renderAssist();
  const alreadyRunning=state.running;
  let started=false;
  try{
    if(!await command('start',{match_id:turn.id,ply:turn.ply})){
      turnFeedback($('message').textContent||'Could not start the clock.',true);
      return;
    }
    started=true;
    turnFeedback('Opening '+turn.player+' and preparing the draft…');
    const result=await bridgeCall('prepare',{url,prompt:turn.prompt,player:turn.player});
    if(result.filled){turnFeedback(turn.player+' prompt ready ('+(result.mode||'composer')+'). Confirm Send in the chat.');return;}
    throw Error(result.reason+' Use the manual Copy prompt fallback if needed.');
  }catch(e){
    if(started&&!alreadyRunning&&state?.id===turn.id&&state.moves.length+1===turn.ply)await command('pause');
    turnFeedback(e.message,true);
  }finally{preparing=false;renderAssist();}
}
$('prepare').onclick=prepareTurn;
$('importMove').onclick=async()=>{
  if(!state||archive||busy||preparing||!state.running)return;
  try{
    // This is deliberately an explicit clipboard import after the human copies.
    const raw=await navigator.clipboard.readText();
    $('response').value=raw;
    if(await command('move',{response:raw})){
      replay=null;$('response').value='';message('Move accepted. Spectator analysis queued.');render();pollReview();
      if($('autoNext').checked&&state.result==='*')await prepareTurn();
    }
  }catch(e){message('Clipboard import failed: '+e.message+'. Paste the response manually.');}
};
$('autoNext').checked=localStorage.getItem('arena.autoNext')==='1';
$('autoNext').onchange=()=>localStorage.setItem('arena.autoNext',$('autoNext').checked?'1':'0');
detectExtension();
window.addEventListener('focus',detectExtension);
setInterval(()=>{if(!extensionReady)detectExtension();},5000);
