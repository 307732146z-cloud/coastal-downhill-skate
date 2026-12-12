'use strict';
(() => {
 const $ = id => document.getElementById(id);
 const ui = document.body, game=$('game'), movie=$('movie'), screen=$('scene');
 const toolbar=$('toolbar'), hud=$('hud'), modal=$('modal'), wait=$('wait'), credit=$('credit');
 const canvas=(w,h,alpha=true)=>{
    const c=document.createElement('canvas');c.width=w;c.height=h;
    return c.getContext('2d',{alpha});
 };
 const source=canvas(720,1288,false), cut=canvas(384,480), bg=canvas(384,480), frag=canvas(384,480);
 const scene=screen.getContext('2d',{alpha:false}), ambient=$('ambient').getContext('2d',{alpha:false});
 const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)), pauseIcon=$('pause'), sound=$('sound');
 const mediaFrame='requestVideoFrameCallback' in movie;
 let state='home', mode='free', volumeOn=false;
 let lastFrame=-1, prepared=-1, lastPosition=0, dirty=true, sheetID=-1;
 let steer=0, speed=0, press=0, last=0, requestNo=0, stopped=false, hideTimer, noticeTimer;
 const taps=new Map(), keys=new Map();
 const leftKey=$('left'),rightKey=$('right');
 const levels=[
   {power:5.5,release:6.5,range:.68},
   {power:7.5,release:7.7,range:.80},
   {power:11.5,release:9.3,range:.92}
 ];
 let control=levels[1];
 const choices=[...$('sensitivity').querySelectorAll('button')];
 function setSensitivity(level,save=false){
   if(!levels[level])level=1;
   control=levels[level];
   choices.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===level)));
   if(save){try{localStorage.setItem('coast-control',String(level))}catch{}}
 }
 for(const b of choices)b.addEventListener('click',()=>setSensitivity(+b.dataset.level,true));
 try{setSensitivity(Number(localStorage.getItem('coast-control')??1))}catch{}

 const art=$('poster');
 const frameIndex=t=>clamp(Math.round(t*30),0,track.length-1);
 function screenMode(s){
   state=s; ui.dataset.screen=s;
   $('steering').hidden=s!=='ride'; $('steerSettings').hidden=s!=='pause';
   modal.hidden=!['pause','intro','finish','error'].includes(s);
   pauseIcon.hidden=s!=='ride';hud.hidden=s!=='ride'||mode!=='trial';wait.hidden=s!=='load';
   if (s!=='ride') {clearTimeout(hideTimer);toolbar.classList.remove('quiet')}
 }
 function showTools(ms=1800){
    toolbar.classList.remove('quiet');clearTimeout(hideTimer);
    if(state==='ride')hideTimer=setTimeout(()=>{if(state==='ride')toolbar.classList.add('quiet')},ms);
 }
 function message(text,ms=2400){
   clearTimeout(noticeTimer);$('msg').textContent=text;$('msg').hidden=false;
   noticeTimer=setTimeout(()=>$('msg').hidden=true,ms);
 }
 function backlight(img){ambient.drawImage(img,0,0,40,68)}
 if(art.complete && art.naturalWidth)backlight(art);else art.onload=()=>{if(state==='home')backlight(art)};
 function changeSound(yes){
   volumeOn=yes;movie.muted=!yes;
   sound.querySelector('use').setAttribute('href',yes?'#s-sound':'#s-muted');
   sound.title=yes?'关闭原声':'开启原声';sound.setAttribute('aria-label',sound.title);
   sound.setAttribute('aria-pressed',String(yes));
 }
 const sources=movie.canPlayType('video/mp4; codecs="avc1.64001f, mp4a.40.2"')?['mp4','webm']:['webm','mp4'];
 let which=0;
 function setSource(){
    movie.src='downhill.'+sources[which];movie.load();
 }
 // Keep the unmodified film for the neutral position. Decode a short sliding window of full-resolution road and rider tiles.
 const batch=10,sheets=Math.ceil(track.length/batch);
 const bank=new Array(sheets), live=new Map(), pending=new Map();
 let wanted=0, epoch=0, recovering=false;
 const fname=i=>'ride'+String(i).padStart(2,'0')+'.webp';
 const dataFor=i=>bank[i]??=(async()=>{
    let error;
    for(let n=0;n<3;n++) {
      try{
        const result=await fetch(fname(i),{cache:n?'reload':'default'});
        if(!result.ok)throw Error('HTTP '+result.status);
        return await result.blob();
      }catch(err){error=err;await new Promise(ok=>setTimeout(ok,250*(n+1)))}
    }
    throw error;
 })();
 async function unpack(i){
    if(live.has(i))return live.get(i);
    if(pending.has(i))return pending.get(i);
    const promise=(async()=>{
      let img;
      if(location.protocol==='file:'){
         img=new Image();img.src=fname(i);await img.decode();
      }else{
         const b=await dataFor(i);
         if(window.createImageBitmap){try{img=await createImageBitmap(b)}catch{}}
         if(!img){
           const url=URL.createObjectURL(b);
           try{img=new Image();img.src=url;await img.decode()}finally{URL.revokeObjectURL(url)}
         }
      }
      if((img.width||img.naturalWidth)!==1920||(img.height||img.naturalHeight)!==1920)throw Error('layer');
      live.set(i,img);return img;
    })();
    pending.set(i,promise);
    try{return await promise}finally{pending.delete(i)}
 }
 function warm(i){
    if(wanted===i && live.has(i)&&live.has((i+1)%sheets))return;
    wanted=i;
    for(let d=0;d<=2;d++){
       const k=(i+d)%sheets;
       if(!pending.has(k)&&!live.has(k))unpack(k).catch(()=>{bank[k]=undefined});
    }
    for(const [k,img] of live){
       const d=(k+sheets-i)%sheets;
       if(d>2&&d!==sheets-1){live.delete(k);img.close?.()}
    }
 }
 warm(0);
 if(location.protocol!=='file:'){
    let next=3;
    const pull=async()=>{while(next<sheets){const n=next++;try{await dataFor(n)}catch{bank[n]=undefined}}};
    for(let i=0;i<3;i++)pull();
 }
 function resetControls(){
   clearInput();steer=speed=0;dirty=true;
 }
 // Per-bend limits in original (720 px) road coordinates, interpolated between track samples.
 const bounds=[
  [0,182,82],[19,195,165],[38,110,209],[49,93,184],[58,140,162],[67,198,126],
  [73,179,49],[80,112,10],[88,75,15],[96,145,24],[104,191,80],[113,184,140],
  [120,164,107],[128,155,110],[136,173,156],[146,143,82],[153,114,9],[162,100,9],
  [171,132,51],[184,170,118],[194,153,135],[206,162,131],[214,166,100],[220,127,85],
  [225,89,104],[231,85,127],[240,111,117],[252,168,163],[267,193,93],[280,206,83],
  [293,201,108],[305,186,134],[318,190,165],[334,144,198],[345,166,169],[359,110,191],
  [369,105,191],[379,80,155],[391,61,178],[402,123,192],[415,175,157],[427,155,143],
  [438,97,124],[448,115,71],[456,126,68],[467,118,158],[473,161,178]
 ];
 const reach=track.map(([,,x],f)=>{
   let i=1;while(bounds[i][0]<f)i++;
   let a=bounds[i-1],b=bounds[i],w=(f-a[0])/(b[0]-a[0]);w=w*w*(3-2*w);
   return [Math.min(x-54,a[1]+w*(b[1]-a[1])),Math.min(671-x,a[2]+w*(b[2]-a[2]))];
 });
 function capture(t){
   if(movie.readyState<2||!movie.videoWidth)return;
   let frame=null;
   try{
     if(typeof VideoFrame==='function'){
       try{
          frame=new VideoFrame(movie);
          const ts=frame.timestamp/1e6;
          if(Number.isFinite(ts)&&Math.abs(ts-t)<.08)t=ts;
       }catch{}
     }
     const j=frameIndex(t);
     if(j===lastFrame&&!stopped)return;
     source.drawImage(frame||movie,0,0,720,1288);
     lastFrame=j; prepared=-1;dirty=true;
     let k=Math.floor(j/batch);
     if(k!==sheetID){sheetID=k;warm(k)}
     if(j%3===0 || j===1)backlight(source.canvas);
   } finally {frame?.close()}
 }
 async function missingSheet(id){
    if(recovering||state!=='ride')return;
    recovering=true;
    const token=epoch;
    try{
        const loading=unpack(id);
        const slow=setTimeout(()=>{if(state==='ride'&&epoch===token&&sheetID===id)message('正在加载这一段滑道…',1800)},350);
        try{await loading}finally{clearTimeout(slow)}
        if(state==='ride'&&epoch===token)dirty=true;
    }catch{
        bank[id]=undefined;
        if(state==='ride'&&epoch===token&&sheetID===id)fail();
    }finally{recovering=false}
 }
 function nextFrame(_,meta){
    if(state==='ride'||state==='load')capture(meta.mediaTime);
    movie.requestVideoFrameCallback(nextFrame);
 }
 if(mediaFrame)movie.requestVideoFrameCallback(nextFrame);
 function prep(){
    const layer=live.get(sheetID);
    if(!layer||lastFrame<0)return false;
    const tile=lastFrame%batch,[lx,ly]=track[lastFrame],top=ly+608;
    const atlasX=tile%5*384,atlasY=Math.floor(tile/5)*480;
    frag.drawImage(source.canvas,lx,top,384,480,0,0,384,480);
    // Reconstruct a small piece of moving texture under the static source attribution.
    // Place the original fixed lettering back in the same screen position after steering.
    const dx=301-lx,dy=1107-top;
    if(dx<384&&dx+119>0&&dy<480&&dy+18>0){
       frag.drawImage(source.canvas,301,1102,119,5,dx,dy,119,9);
       frag.drawImage(source.canvas,301,1125,119,5,dx,dy+9,119,9);
    }
    cut.globalCompositeOperation='source-over';cut.clearRect(0,0,384,480);
    cut.drawImage(layer,atlasX,atlasY+960,384,480,0,0,384,480);
    cut.globalCompositeOperation='source-in';cut.drawImage(frag.canvas,0,0);
    cut.globalCompositeOperation='source-over';
    bg.clearRect(0,0,384,480);
    bg.drawImage(layer,atlasX,atlasY,384,480,0,0,384,480);
    prepared=lastFrame;
    return true;
 }
 function draw(){
    if(lastFrame<0)return;
    const j=lastFrame, [lx,ly,bx,by]=track[j], u=clamp(steer,-1,1);
    const shift=u*reach[j][u<0?0:1]*control.range, y=by+608;
    scene.drawImage(source.canvas,0,0);
    if(Math.abs(shift)>.36||Math.abs(u)>.04){
       if(prepared!==j&&!prep()){missingSheet(sheetID);dirty=true;return}
       scene.save();
       scene.globalAlpha=Math.min(1,Math.abs(shift)/3.5+Math.abs(u));
       scene.drawImage(bg.canvas,lx,ly+608);
       // Turn about the deck. The rider banks into the change of direction while the board stays on the road.
       scene.save();
       const bank=clamp(.068*u+speed*.005,-.092,.092)*control.range;
       scene.translate(bx+shift,y+Math.abs(u)*.8);scene.rotate(bank);
       scene.drawImage(cut.canvas,lx-bx,ly-by);scene.restore();
       if(credit.complete&&credit.naturalWidth)scene.drawImage(credit,301,1107);
       scene.restore();
    }
    lastPosition=steer;dirty=false;
 }
 // Each gate scores actual sustained lean during its approach, not a key hit.
 const gates=[[1.72,1],[3.42,-1],[4.86,1],[6.54,-1],[8.48,1],[10.13,-1],[12.04,1],[14.84,-1]];
 let score=0,gate=0,held=0,cueIndex=-1,prevTime=0,verdictUntil=0;
 const cue=$('cue'),verdict=$('verdict'),dots=$('checkpoints');
 function resetTrial(){
   gate=score=held=prevTime=verdictUntil=0;cueIndex=-1;
   dots.replaceChildren(...gates.map(()=>document.createElement('i')));
   $('counter').textContent='0 / '+gates.length;cue.hidden=verdict.hidden=true;
 }
 function check(t){
    const dt=Math.min(.10,Math.max(0,t-prevTime));prevTime=t;
    if(t>verdictUntil)verdict.hidden=true;
    if(gate===gates.length)return;
    const [end,side]=gates[gate];
    if(t<end-1.22)return;
    if(cueIndex!==gate){
       cueIndex=gate;cue.hidden=false;verdict.hidden=true;cue.classList.toggle('right',side>0);
       $('turn').textContent=side>0?'向右压弯':'向左压弯';held=0;
    }
    if(steer*side>.46)held=Math.min(.39,held+dt);
    else if(steer*side<.1)held=Math.max(0,held-dt*1.5);
    $('hold').style.transform='scaleX('+Math.min(1,held/.39)+')';
    if(held>=.388||t>=end){
        const ok=held>=.388;score+=Number(ok);
        dots.children[gate].className=ok?'on':'miss';
        $('counter').textContent=score+' / '+gates.length;
        verdict.textContent=ok?'压弯成功':'错过弯道';verdict.classList.toggle('missed',!ok);
        verdictUntil=Math.min(t+.5,gates[gate+1]?.[0]-1.25||15.8);verdict.hidden=false;cue.hidden=true;gate++;
    }
 }
 function endTrial(){
   if(mode!=='trial'||state!=='ride')return;
   stopMotion();let best=score;
   try{best=Math.max(score,+(localStorage.getItem('coast-best')||0));localStorage.setItem('coast-best',String(best))}catch{}
   dialog('finish',score===8?'全弯通过！':('通过 '+score+' / 8 弯'),'本机最佳  '+best+' / 8','再来一次');
 }
 function tick(now){
   if(state!=='ride')return;
   const dt=Math.min(.055,(now-last)/1000);last=now;
   // Stable damped steering, independent of screen refresh rate.
   let left=dt;
   while(left>0){
     const h=Math.min(1/120,left);left-=h;
     const k=press?control.power:control.release;
     speed+=((press-steer)*k*k-2*k*speed)*h;steer+=speed*h;
   }
   if(!press&&Math.abs(steer)<.001&&Math.abs(speed)<.02){steer=speed=0}
   if(!mediaFrame || (movie.currentTime-lastFrame/30>.112 || lastFrame/30-movie.currentTime>.18))capture(movie.currentTime);
   if(dirty||Math.abs(steer-lastPosition)>.0003||(!steer&&lastPosition))draw();
   if(mode==='trial')check(movie.currentTime);
   requestNo=requestAnimationFrame(tick);
 }
 function stopMotion(){
   epoch++;movie.pause();cancelAnimationFrame(requestNo);stopped=true;
   clearInput();
 }
 function dialog(kind,title,desc,label){
   screenMode(kind);$('heading').textContent=title;$('desc').textContent=desc;
   $('go').querySelector('span').textContent=label;
   $('go').querySelector('use').setAttribute('href',kind==='finish'||kind==='error'?'#s-replay':'#s-play');
   $('retry').hidden=kind!=='pause';
   $('kicker').textContent=mode==='free'?'FREE RIDE':'CARVE CHALLENGE';
   $('msg').hidden=true;
 }
 function pause(){
   if(state!=='ride')return;
   stopMotion();dialog('pause','滑行暂停',mode==='free'?'长按底部方向键转向，松开回正。':'按提示长按底部方向键，直到黄条填满。','继续滑行');
 }
 function fail(){
    stopMotion();dialog('error','滑道加载中断','请检查网络连接后重试。','重新加载');
 }
 function home(){
   stopMotion();screenMode('home');resetControls();lastFrame=-1;sheetID=-1;
   scene.clearRect(0,0,720,1288);screen.style.visibility='hidden';
   if(movie.readyState>=1)movie.currentTime=0;
   if(art.complete&&art.naturalWidth)backlight(art);warm(0);
 }
 function retrySource(){
    if(which===0){which=1;setSource();return true}
    return false;
 }
 movie.addEventListener('error',()=>{
    if(!movie.error)return;
    if(state==='home'){retrySource();return}
    if(state==='ride'){if(retrySource())start(mode);else fail()}
 });
 async function start(chosen,resume=false){
   const token=++epoch;mode=chosen;clearTimeout(noticeTimer);$('msg').hidden=true;
   if(!resume){
      resetControls();resetTrial();lastFrame=-1;sheetID=-1;prepared=-1;
      if(movie.readyState>=1)movie.currentTime=0;
      if(art.complete&&art.naturalWidth)backlight(art);
   }
   if(movie.error){which=0;setSource()}
   screenMode('load');screen.style.visibility=resume?'visible':'hidden';
   movie.loop=mode==='free';movie.muted=!volumeOn;
   const id=resume?Math.floor(frameIndex(movie.currentTime)/batch):0;warm(id);
   try{
     // Start from the user gesture (also needed by phones with strict media policies).
     const play=movie.play().catch(async err=>{
       if(token!==epoch)return;
       if(err.name==='NotAllowedError'&&volumeOn){changeSound(false);return movie.play()}
       if(err.name==='NotSupportedError'&&retrySource())return movie.play();
       throw err;
     });
     await Promise.all([play,unpack(id)]);
     if(token!==epoch)return;
     if(!resume&&movie.currentTime>.25)movie.currentTime=0;
     capture(movie.currentTime);draw();screen.style.visibility='visible';
     stopped=false;screenMode('ride');showTools();last=performance.now();
     cancelAnimationFrame(requestNo);requestNo=requestAnimationFrame(tick);
   }catch(e){if(token===epoch){bank[id]=undefined;fail()}}
 }
 movie.addEventListener('ended',endTrial);
 movie.addEventListener('waiting',()=>{
    if(state==='ride'&&!movie.seeking)message('正在缓冲…',10000);
 });
 movie.addEventListener('playing',()=>{$('msg').hidden=true});
 movie.addEventListener('pause',()=>{if(state==='ride'&&!movie.ended&&movie.paused&&!stopped)pause()});
 function chooseRace(){
    mode='trial';dialog('intro','弯道挑战','跟随 8 个提示，按住对应的方向键，直到黄条填满。','开始挑战');
 }
 function runDialog(){start(mode,state==='pause')}
 function button(id,fn){$(id).addEventListener('click',e=>{e.currentTarget.blur();fn()})}
 button('free',()=>start('free'));button('race',chooseRace);button('go',runDialog);
 button('home',home);button('retry',()=>start(mode));button('pause',pause);
 button('sound',()=>{changeSound(!volumeOn);showTools()});
 if(!document.fullscreenEnabled&&!document.documentElement.webkitRequestFullscreen)$('full').hidden=true;
 button('full',async()=>{
    try{
       if(document.fullscreenElement||document.webkitFullscreenElement)await (document.exitFullscreen||document.webkitExitFullscreen).call(document);
       else await (document.documentElement.requestFullscreen||document.documentElement.webkitRequestFullscreen).call(document.documentElement);
    }catch{message('当前浏览器不支持全屏')}
    showTools();
 });
 function updateFull(){
   const open=!!(document.fullscreenElement||document.webkitFullscreenElement);
   $('full').querySelector('use').setAttribute('href',open?'#s-collapse':'#s-expand');
   $('full').title=open?'退出全屏':'全屏';$('full').setAttribute('aria-label',$('full').title);
 }
 document.addEventListener('fullscreenchange',updateFull);document.addEventListener('webkitfullscreenchange',updateFull);
 function input(){
    const list=[...keys.values(),...taps.values()];
    const target=list.length?list[list.length-1]:0;
    if(target!==press){
       // End a short tap without letting inertia turn it into a full swerve.
       if(!target)speed*=.30;
       else if(target*speed<0)speed*=.18;
       press=target;
    }
    leftKey.classList.toggle('down',press<0);
    rightKey.classList.toggle('down',press>0);
 }
 function clearInput(){taps.clear();keys.clear();input()}
 function steeringKey(btn,dir){
    const release=e=>{if(taps.delete(e.pointerId))input()};
    btn.addEventListener('pointerdown',e=>{
       if(state!=='ride'||e.button!==0)return;
       e.preventDefault();
       try{btn.setPointerCapture(e.pointerId)}catch{}
       taps.set(e.pointerId,dir);input();
    });
    btn.addEventListener('pointermove',e=>{
       if(!taps.has(e.pointerId))return;
       const b=btn.getBoundingClientRect();
       if(e.clientX<b.left-6||e.clientX>b.right+6||e.clientY<b.top-6||e.clientY>b.bottom+6)release(e);
    });
    btn.addEventListener('lostpointercapture',release);
    // Keyboard navigation and assistive activation work without tapping the road.
    btn.addEventListener('click',e=>{
       if(e.detail||e.pointerType||state!=='ride')return;
       const key=Symbol();taps.set(key,dir);input();
       setTimeout(()=>{if(taps.delete(key))input()},350);
    });
 }
 steeringKey(leftKey,-1);steeringKey(rightKey,1);
 for(const type of ['pointerup','pointercancel'])window.addEventListener(type,e=>{
   if(taps.delete(e.pointerId))input();
 },true);
 // The top edge only reveals pause/audio tools. No direction changes outside the two controls.
 game.addEventListener('pointerdown',e=>{
    if(state==='ride'&&e.clientY<Math.max(innerHeight*.16,toolbar.getBoundingClientRect().bottom+10))showTools();
 });
 game.addEventListener('pointermove',e=>{
    if(e.pointerType==='mouse'&&state==='ride'&&e.clientY<innerHeight*.24)showTools();
 });
 const dirs={ArrowLeft:-1,ArrowRight:1,KeyA:-1,KeyD:1};
 window.addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    if(e.code in dirs){
      e.preventDefault();if(e.repeat)return;
      if(state==='home')start('free');
      if(state==='ride'||state==='load'){keys.set(e.code,dirs[e.code]);input()}
    }else if(!e.repeat){
      if(e.code==='Escape'){if(state==='ride')pause();else if(['pause','intro','finish','error'].includes(state))home()}
      if(e.code==='KeyM'){changeSound(!volumeOn);showTools()}
      if(e.target.tagName==='BUTTON')return;
      if(e.code==='Space'||e.code==='Enter'){
        e.preventDefault();
        if(state==='ride')pause();else if(state==='home')start('free');else if(!modal.hidden)runDialog();
      }
    }
 });
 window.addEventListener('keyup',e=>{keys.delete(e.code);input()});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
 window.addEventListener('blur',clearInput);
 game.addEventListener('contextmenu',e=>e.preventDefault());
 screen.style.visibility='hidden';changeSound(false);setSource();
})();
