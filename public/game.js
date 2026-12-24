import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";
const socket = io();
const $ = id => document.getElementById(id);
let myId=null, roomCode="", isHost=false, myRole="survivor", roomState=null;
let scene,camera,renderer,clock,player,remote=new Map(), buildings=[], keys={}, yaw=0,pitch=0;
let started=false, lastSend=0, ammo=12,reserve=48, noticeTimer=null, joystick={x:0,y:0}, pointerLocked=false;
const raycaster=new THREE.Raycaster();
const mat=(color,roughness=0.85)=>new THREE.MeshStandardMaterial({color,roughness});
const mats={ground:mat(0x343b3c),road:mat(0x202629),wall:mat(0x555b5d),glass:new THREE.MeshStandardMaterial({color:0x314c58,roughness:.2,metalness:.35}),survivor:mat(0x31566d),zombie:mat(0x78904b),dark:mat(0x171b1c),skin:mat(0xb7a18b),red:mat(0x9c2823),yellow:mat(0xb18a3d)};
function show(which){["menu","lobby","game"].forEach(x=>$(x).classList.toggle("hidden",x!==which));}
function toast(s){$("notice").textContent=s;$("notice").classList.add("show");clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$("notice").classList.remove("show"),2200);}
function addFeed(s){const el=document.createElement("div");el.textContent=s;$("feed").prepend(el);while($("feed").children.length>5)$("feed").lastChild.remove();setTimeout(()=>el.remove(),9000);}
function init3D(){
  if(renderer)return;
  scene=new THREE.Scene();scene.background=new THREE.Color(0x879397);scene.fog=new THREE.Fog(0x879397,38,115);
  camera=new THREE.PerspectiveCamera(70,innerWidth/innerHeight,.1,180);
  renderer=new THREE.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.8));renderer.setSize(innerWidth,innerHeight);renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;$("scene").appendChild(renderer.domElement);
  const hemi=new THREE.HemisphereLight(0xc5d5dc,0x30302a,2.1);scene.add(hemi);
  const sun=new THREE.DirectionalLight(0xffe2bf,2.2);sun.position.set(-25,45,20);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);scene.add(sun);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(110,110),mats.ground);ground.rotation.x=-Math.PI/2;ground.receiveShadow=true;scene.add(ground);
  // Cross-shaped asphalt roads through a small ruined city.
  const road1=new THREE.Mesh(new THREE.PlaneGeometry(110,12),mats.road);road1.rotation.x=-Math.PI/2;road1.position.y=.015;scene.add(road1);
  const road2=new THREE.Mesh(new THREE.PlaneGeometry(12,110),mats.road);road2.rotation.x=-Math.PI/2;road2.position.y=.02;scene.add(road2);
  for(let i=-45;i<=45;i+=9){const stripe=new THREE.Mesh(new THREE.PlaneGeometry(3,.16),mats.yellow);stripe.rotation.x=-Math.PI/2;stripe.position.set(i,.04,0);scene.add(stripe);const stripe2=stripe.clone();stripe2.rotation.z=Math.PI/2;stripe2.position.set(0,.045,i);scene.add(stripe2);}
  // Buildings with hollow ground-floor entrances and visible interior floors.
  const spots=[[-24,-24],[-24,24],[24,-24],[24,24],[-39,0],[39,0],[0,-39],[0,39]];
  spots.forEach(([x,z],i)=>makeBuilding(x,z,i));
  // Street lamps and rubble.
  for(let i=0;i<18;i++){const x=(Math.random()-.5)*82,z=(Math.random()-.5)*82;if(Math.abs(x)<9||Math.abs(z)<9)continue;const box=new THREE.Mesh(new THREE.BoxGeometry(1+Math.random()*2,.4,1+Math.random()*2),mats.wall);box.position.set(x,.2,z);box.rotation.y=Math.random()*3;box.castShadow=true;scene.add(box);}
  const grid=new THREE.GridHelper(110,55,0x586365,0x586365);grid.position.y=.025;grid.material.transparent=true;grid.material.opacity=.15;scene.add(grid);
  clock=new THREE.Clock();window.addEventListener("resize",resize);renderer.domElement.addEventListener("click",()=>{if(!isTouch())renderer.domElement.requestPointerLock?.();});
  document.addEventListener("pointerlockchange",()=>pointerLocked=document.pointerLockElement===renderer.domElement);
  document.addEventListener("mousemove",e=>{if(pointerLocked){yaw-=e.movementX*.0022;pitch=Math.max(-.65,Math.min(.5,pitch-e.movementY*.0018));}});
  animate();
}
function makeBuilding(x,z,i){
  const w=i%3===0?13:10,d=i%2===0?11:13,h=8+(i%3)*2;
  const group=new THREE.Group();group.position.set(x,0,z);scene.add(group);
  const floor=new THREE.Mesh(new THREE.BoxGeometry(w,.35,d),mat(0x4c5050));floor.position.y=.18;floor.receiveShadow=true;group.add(floor);
  const thick=.65,door=2.4;
  const pieces=[
    [w, h, thick, 0,h/2,-d/2],[w,h,thick,0,h/2,d/2],
    [thick,h,d,-w/2,h/2,0],[thick,h,d,w/2,h/2,0]
  ];
  pieces.forEach(([a,b,c,px,py,pz],idx)=>{
    if(idx===2){ // front wall split around an open doorway
      addWall(group,thick,h,d/2,-w/2+thick/2,h/2,0);
      addWall(group,thick,h,d/2,w/2-thick/2,h/2,0);
      addWall(group,w-door,thick,thick,0,h-.3,0);
    }else addWall(group,a,b,c,px,py,pz);
  });
  // Interior cover and second-floor balcony slab, leaving room to move inside.
  const roof=new THREE.Mesh(new THREE.BoxGeometry(w,.5,d),mat(0x353b3d));roof.position.y=h;roof.castShadow=true;group.add(roof);
  const sign=new THREE.Mesh(new THREE.BoxGeometry(w*.55,1.1,.16),mats.red);sign.position.set(0,h*.72,d/2+.1);group.add(sign);
  const winMat=mats.glass;
  for(let side=0;side<4;side++){const win=new THREE.Mesh(new THREE.BoxGeometry(2,1.5,.12),winMat);if(side<2){win.position.set(side===0?-w/2-.03:w/2+.03,3,0);win.rotation.y=Math.PI/2;}else win.position.set(0,3,side===2?-d/2-.03:d/2+.03);group.add(win);}
  buildings.push({x,z,w,d,h});
}
function addWall(g,a,b,c,x,y,z){const m=new THREE.Mesh(new THREE.BoxGeometry(a,b,c),mats.wall);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;g.add(m);}
function makeCharacter(role){
  const g=new THREE.Group();const bodyMat=role==="zombie"?mats.zombie:mats.survivor;
  const torso=new THREE.Mesh(new THREE.BoxGeometry(.72,1.05,.42),bodyMat);torso.position.y=1.25;torso.castShadow=true;g.add(torso);
  const head=new THREE.Mesh(new THREE.SphereGeometry(.28,12,10),mats.skin);head.position.y=2;head.castShadow=true;g.add(head);
  const legs=[];
  for(const x of [-.2,.2]){const leg=new THREE.Mesh(new THREE.BoxGeometry(.23,.75,.25),mats.dark);leg.position.set(x,.45,0);leg.castShadow=true;g.add(leg);legs.push(leg);}
  for(const x of [-.5,.5]){const arm=new THREE.Mesh(new THREE.BoxGeometry(.2,.8,.22),bodyMat);arm.position.set(x,1.25,0);arm.rotation.z=x*.5;g.add(arm);}
  if(role==="survivor"){const gun=new THREE.Mesh(new THREE.BoxGeometry(.12,.15,.8),mats.dark);gun.position.set(.43,1.35,-.45);g.add(gun);}
  else {const eyes=new THREE.Mesh(new THREE.BoxGeometry(.34,.08,.05),mats.red);eyes.position.set(0,2.02,-.25);g.add(eyes);}
  g.userData.legs=legs;g.userData.role=role;return g;
}
function isTouch(){return matchMedia("(pointer:coarse)").matches||innerWidth<800;}
function resize(){if(!renderer)return;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}
function playerById(id){return roomState?.players?.find(p=>p.id===id);}
function syncPlayers(state){
  roomState=state;
  const alive=state.players.filter(p=>p.alive).length;$("aliveCount").textContent=alive+"/"+state.players.length;
  for(const p of state.players){
    if(p.id===myId){myRole=p.role;$("roleTag").textContent=p.alive?(p.role==="zombie"?"ZOMBIE — GIGIT PEMAIN":"SURVIVOR — BERTAHAN"):"TERELIMINASI";$("roleTag").className="role-tag "+p.role;$("score").textContent=p.score;$("ammo").textContent=p.ammo+" / "+p.reserve;$("ammoBox").classList.toggle("hidden",p.role!=="survivor");$("biteBtn").classList.toggle("hidden",p.role!=="zombie");continue;}
    let obj=remote.get(p.id);
    if(!obj){obj=makeCharacter(p.role);scene.add(obj);remote.set(p.id,obj);}
    if(obj.userData.role!==p.role){scene.remove(obj);obj=makeCharacter(p.role);scene.add(obj);remote.set(p.id,obj);}
    obj.visible=p.alive;obj.position.set(p.x,0,p.z);obj.rotation.y=p.rot;
  }
  for(const [id,obj] of remote){if(!state.players.some(p=>p.id===id)){scene.remove(obj);remote.delete(id);}}
  if(state.status==="lobby")renderLobby(state);
}
function renderLobby(s){
  $("codeLabel").textContent=s.code;$("playerCount").textContent=s.players.length+" pemain";
  $("playerList").innerHTML="";
  s.players.forEach(p=>{const d=document.createElement("div");d.className="player-item"+(p.id===s.hostId?" host":"");d.textContent=p.name;$("playerList").appendChild(d);});
  $("startBtn").disabled=myId!==s.hostId||s.players.length<2;
  $("lobbyNote").textContent=myId===s.hostId?"Kamu host. Mulai saat teman sudah bergabung.":"Menunggu host memulai ronde.";
}
function animate(){
  requestAnimationFrame(animate);if(!renderer)return;const dt=Math.min(clock.getDelta(),.05);
  if(started&&player){
    const p=player;let forward=(keys.KeyW?1:0)-(keys.KeyS?1:0)-joystick.y;let strafe=(keys.KeyD?1:0)-(keys.KeyA?1:0)+joystick.x;
    const len=Math.hypot(forward,strafe);if(len>1){forward/=len;strafe/=len;}
    const speed=(keys.ShiftLeft||keys.ShiftRight?8:5)*(myRole==="zombie"?1.12:1);
    p.position.x+=(Math.sin(yaw)*forward+Math.cos(yaw)*strafe)*speed*dt;
    p.position.z+=(Math.cos(yaw)*forward-Math.sin(yaw)*strafe)*speed*dt;
    p.position.x=THREE.MathUtils.clamp(p.position.x,-43,43);p.position.z=THREE.MathUtils.clamp(p.position.z,-43,43);
    p.rotation.y=yaw;
    camera.position.set(p.position.x,p.position.y+2.1,p.position.z);
    const dir=new THREE.Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    camera.lookAt(camera.position.clone().add(dir.multiplyScalar(8)));
    const now=performance.now();if(now-lastSend>80){socket.emit("move",{x:p.position.x,z:p.position.z,rot:yaw});lastSend=now;}
    // Animate a subtle walking cycle.
    const legs=p.userData.legs;if(legs){const moving=len>.08;legs[0].rotation.x=moving?Math.sin(now*.012)*.55:0;legs[1].rotation.x=moving?-Math.sin(now*.012)*.55:0;}
  }
  if(roomState?.status==="playing"&&roomState.roundEndsAt){const sec=Math.max(0,Math.ceil((roomState.roundEndsAt-Date.now())/1000));$("timer").textContent=String(Math.floor(sec/60)).padStart(2,"0")+":"+String(sec%60).padStart(2,"0");}
  renderer.render(scene,camera);
}
function nearestTarget(role,maxDist,angleLimit){
  if(!roomState||!player)return null;let best=null,bestDist=maxDist;
  for(const p of roomState.players){if(p.id===myId||!p.alive||p.role!==role)continue;const dx=p.x-player.position.x,dz=p.z-player.position.z,d=Math.hypot(dx,dz);if(d>bestDist)continue;const a=Math.atan2(dx,dz),diff=Math.atan2(Math.sin(a-yaw),Math.cos(a-yaw));if(Math.abs(diff)<=angleLimit){best=p;bestDist=d;}}
  return best;
}
function fire(){if(!started||myRole!=="survivor")return;const t=nearestTarget("zombie",28,.24);socket.emit("shoot",{targetId:t?.id||"",aim:yaw});}
function bite(){if(!started||myRole!=="zombie")return;const t=nearestTarget("survivor",2.6,1.2);if(t)socket.emit("bite",{targetId:t.id});else toast("Dekati survivor untuk menggigit!");}
function joinSuccess(data){roomCode=data.code;isHost=data.host;$("hudRoom").textContent=roomCode;$("inviteLink").value=location.origin+location.pathname+"?room="+roomCode;show("lobby");}
$("createBtn").onclick=()=>{const name=$("playerName").value.trim();if(!name)return $("menuError").textContent="Masukkan nama pemain.";socket.emit("createRoom",{name});};
$("joinBtn").onclick=()=>{const name=$("playerName").value.trim(),code=$("roomCode").value.trim();if(!name||!code)return $("menuError").textContent="Isi nama dan kode room.";socket.emit("joinRoom",{name,code});};
$("copyBtn").onclick=async()=>{try{await navigator.clipboard.writeText($("inviteLink").value);toast("Link undangan disalin!");}catch(e){$("inviteLink").select();document.execCommand("copy");toast("Link undangan disalin!");}};
$("startBtn").onclick=()=>socket.emit("startRound");
$("backLobby").onclick=()=>{location.href=location.pathname+"?room="+roomCode;};
$("fireBtn").onclick=fire;$("biteBtn").onclick=bite;$("jumpBtn").onclick=()=>{if(player)player.position.y=.3;setTimeout(()=>{if(player)player.position.y=0;},180);};
document.addEventListener("keydown",e=>{keys[e.code]=true;if(e.code==="KeyR")socket.emit("reload");});
document.addEventListener("keyup",e=>keys[e.code]=false);
document.addEventListener("mousedown",e=>{if(e.button===0&&pointerLocked)fire();});
const joy=$("joystick"),stick=$("stick");let joyId=null;
joy.addEventListener("pointerdown",e=>{joyId=e.pointerId;joy.setPointerCapture(joyId);joyMove(e);});
joy.addEventListener("pointermove",e=>{if(e.pointerId===joyId)joyMove(e);});
function joyMove(e){const r=joy.getBoundingClientRect(),dx=e.clientX-(r.left+r.width/2),dy=e.clientY-(r.top+r.height/2),m=Math.min(35,Math.hypot(dx,dy)),a=Math.atan2(dy,dx);joystick.x=Math.cos(a)*m/35;joystick.y=-Math.sin(a)*m/35;stick.style.transform=`translate(${joystick.x*35}px,${-joystick.y*35}px)`;}
function joyEnd(){joyId=null;joystick={x:0,y:0};stick.style.transform="translate(0,0)";}
joy.addEventListener("pointerup",joyEnd);joy.addEventListener("pointercancel",joyEnd);
let touchX=null,touchY=null;
$("scene").addEventListener("touchstart",e=>{if(e.touches.length){touchX=e.touches[0].clientX;touchY=e.touches[0].clientY;}},{passive:true});
$("scene").addEventListener("touchmove",e=>{if(touchX!==null&&e.touches.length){const t=e.touches[0];yaw-=(t.clientX-touchX)*.006;pitch=THREE.MathUtils.clamp(pitch-(t.clientY-touchY)*.004,-.6,.45);touchX=t.clientX;touchY=t.clientY;}},{passive:true});
$("scene").addEventListener("touchend",()=>{touchX=null;touchY=null;});
socket.on("connect",()=>myId=socket.id);
socket.on("joined",joinSuccess);
socket.on("joinError",s=>$("menuError").textContent=s);
socket.on("notice",toast);
socket.on("feed",addFeed);
socket.on("roomState",s=>{if(!renderer)init3D();syncPlayers(s);if(s.status==="lobby"&&roomCode)show("lobby");});
socket.on("playerMoved",p=>{const obj=remote.get(p.id);if(obj){obj.position.x=p.x;obj.position.z=p.z;obj.rotation.y=p.rot;}});
socket.on("roundStarted",()=>{
  init3D();started=true;$("gameOver").classList.add("hidden");show("game");
  const me=playerById(myId);if(!player){player=makeCharacter(me?.role||"survivor");scene.add(player);}
  player.position.set(me?.x||0,0,me?.z||0);yaw=me?.rot||0;toast("Ronde dimulai! Periksa peranmu.");
});
socket.on("roundOver",data=>{
  started=false;$("gameOver").classList.remove("hidden");$("resultText").textContent=data.reason;
  $("resultTitle").textContent=data.reason.includes("SURVIVORS WIN")?"SURVIVORS WIN":"ZOMBIES WIN";
});
socket.on("shotResult",d=>{$("ammo").textContent=d.ammo+" / "+d.reserve;if(d.hit)toast("ZOMBIE TUMBANG!");});
const inviteRoom=new URLSearchParams(location.search).get("room");if(inviteRoom){$("roomCode").value=inviteRoom;$("playerName").focus();}
