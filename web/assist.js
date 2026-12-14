'use strict';
// Explicitly user-controlled: never read a chat response, never submit a prompt.
let extensionReady=false, preparing=false;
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
  try{const r=await bridgeCall('ping',{},900);extensionReady=r?.version===2;}catch(_){extensionReady=false;}
  renderAssist();
}
function renderAssist(){
  if(!$('prepare'))return;
  const can=!!state&&!archive&&state.result==='*'&&!busy&&!preparing;
  $('prepare').disabled=!can;
  $('importMove').disabled=!can||!state?.running;
  $('extensionStatus').textContent=extensionReady?'Extension connected · user-confirmed send and copy':'Extension not connected · manual fallback available';
  $('extensionStatus').classList.toggle('connected',extensionReady);
}
async function prepareTurn(){
  if(!state||archive||state.result!=='*'||busy||preparing)return;
  const turn={id:state.id,ply:state.moves.length+1,prompt:state.prompt,player:state.player};
  const host=turn.player==='ChatGPT'?'chatgpt.com':'gemini.google.com';
  let url;
  try{url=validLink($(turn.player==='ChatGPT'?'chatUrl':'gemUrl').value,host);}
  catch(e){message(e.message);return;}
  if(!extensionReady){
    // Keep the original flow available if the extension is absent.
    if(await command('start',{match_id:turn.id,ply:turn.ply}))await copyPrompt();
    return;
  }
  preparing=true;renderAssist();
  try{
    // Start the authoritative clock before switching tabs, using a stale-turn guard.
    if(!await command('start',{match_id:turn.id,ply:turn.ply}))return;
    const result=await bridgeCall('prepare',{url,prompt:turn.prompt,player:turn.player});
    message(result.filled?'Prompt prepared. Confirm Send in the chat.':'Chat opened. '+result.reason+' Use Copy prompt and paste manually.');
    if(!result.filled&&state?.id===turn.id&&state.moves.length+1===turn.ply)await command('pause');
  }catch(e){message(e.message);if(state?.id===turn.id&&state.moves.length+1===turn.ply)await command('pause');}
  finally{preparing=false;renderAssist();}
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
