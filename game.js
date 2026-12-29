import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

/* ============ helpers ============ */
const $ = id => document.getElementById(id);
/* safe storage: sandboxed previews throw on localStorage access */
const store = {
  get(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } },
  set(k,v){ try{ localStorage.setItem(k,v); }catch(e){} }
};
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const lerp = (a,b,t)=>a+(b-a)*t;
const sstep = (a,b,x)=>{ const t=clamp((x-a)/(b-a),0,1); return t*t*(3-2*t); };
const easeOutBack = x=>{ const c1=1.70158, c3=c1+1; return 1 + c3*Math.pow(x-1,3) + c1*Math.pow(x-1,2); };
const rand = (a,b)=>a+Math.random()*(b-a);
function hash2(ix,iz){ const s=Math.sin(ix*127.1+iz*311.7)*43758.5453; return s-Math.floor(s); }
function vnoise(x,z){
  const ix=Math.floor(x), iz=Math.floor(z), fx=x-ix, fz=z-iz;
  const ux=fx*fx*(3-2*fx), uz=fz*fz*(3-2*fz);
  const a=hash2(ix,iz), b=hash2(ix+1,iz), c=hash2(ix,iz+1), d=hash2(ix+1,iz+1);
  return lerp(lerp(a,b,ux), lerp(c,d,ux), uz);
}
function groundH(x,z){
  let h=0; const ax=Math.abs(x);
  const side=sstep(85,260,ax); h+=Math.pow(side,1.5)*48;
  const far=sstep(-620,-980,z); h+=Math.pow(far,1.4)*135;
  const back=sstep(30,150,z); h+=back*26;
  const n=(vnoise(x*0.015+7,z*0.015+3)*11 + vnoise(x*0.06,z*0.06)*2.4 - 6.7);
  const mask=Math.max(side,far,sstep(60,150,z)*0.7);
  h+=n*mask;
  const d=Math.hypot(x, z-22);
  const pm=sstep(50,16,d);
  h=h*(1-pm)+29.2*pm;
  return h;
}

/* ============ audio (all synthesized) ============ */
const AU = {
  ctx:null, master:null, noiseBuf:null, windGain:null, echo:null,
  init(){
    if(this.ctx) { this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext; if(!C) return;
    this.ctx = new C();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value=-14; comp.ratio.value=6; comp.connect(this.ctx.destination);
    this.master = this.ctx.createGain(); this.master.gain.value=0.9; this.master.connect(comp);
    const len = this.ctx.sampleRate*2;
    this.noiseBuf = this.ctx.createBuffer(1,len,this.ctx.sampleRate);
    const d=this.noiseBuf.getChannelData(0);
    for(let i=0;i<len;i++) d[i]=Math.random()*2-1;
    // cheap echo for outdoor reverb feel
    this.echo = this.ctx.createDelay(1); this.echo.delayTime.value=0.27;
    const fb=this.ctx.createGain(); fb.gain.value=0.32;
    const ef=this.ctx.createBiquadFilter(); ef.type='lowpass'; ef.frequency.value=1100;
    this.echo.connect(ef); ef.connect(fb); fb.connect(this.echo);
    const eg=this.ctx.createGain(); eg.gain.value=0.35; ef.connect(eg); eg.connect(this.master);
    // wind ambience loop
    const src=this.ctx.createBufferSource(); src.buffer=this.noiseBuf; src.loop=true;
    const bp=this.ctx.createBiquadFilter(); bp.type='bandpass'; bp.frequency.value=480; bp.Q.value=0.4;
    this.windGain=this.ctx.createGain(); this.windGain.gain.value=0;
    src.connect(bp); bp.connect(this.windGain); this.windGain.connect(this.master); src.start();
  },
  now(){ return this.ctx?this.ctx.currentTime:0; },
  noise(t0,dur){ const s=this.ctx.createBufferSource(); s.buffer=this.noiseBuf; s.loop=true; s.start(t0); s.stop(t0+dur+0.05); return s; },
  env(g,t0,peak,dur){ g.gain.setValueAtTime(peak,t0); g.gain.exponentialRampToValueAtTime(0.0008,t0+dur); },
  shot(){
    if(!this.ctx) return; const t=this.now(), C=this.ctx;
    const n=this.noise(t,0.3), f=C.createBiquadFilter(); f.type='lowpass';
    f.frequency.setValueAtTime(9000,t); f.frequency.exponentialRampToValueAtTime(320,t+0.2);
    const g=C.createGain(); this.env(g,t,1.0,0.24);
    n.connect(f); f.connect(g); g.connect(this.master); g.connect(this.echo);
    const o=C.createOscillator(), og=C.createGain(); o.type='sine';
    o.frequency.setValueAtTime(150,t); o.frequency.exponentialRampToValueAtTime(36,t+0.16);
    this.env(og,t,0.9,0.18); o.connect(og); og.connect(this.master); o.start(t); o.stop(t+0.2);
  },
  bolt(open){
    if(!this.ctx) return; const t=this.now(), C=this.ctx;
    const n=this.noise(t,0.08), f=C.createBiquadFilter(); f.type='bandpass'; f.frequency.value=open?2100:1600; f.Q.value=2;
    const g=C.createGain(); this.env(g,t,0.30,0.06);
    n.connect(f); f.connect(g); g.connect(this.master);
    const o=C.createOscillator(), og=C.createGain(); o.type='sine'; o.frequency.value=open?320:240;
    this.env(og,t,0.18,0.05); o.connect(og); og.connect(this.master); o.start(t); o.stop(t+0.07);
  },
  click(){ if(!this.ctx) return; const t=this.now(),C=this.ctx;
    const n=this.noise(t,0.05), f=C.createBiquadFilter(); f.type='highpass'; f.frequency.value=2500;
    const g=C.createGain(); this.env(g,t,0.22,0.04); n.connect(f); f.connect(g); g.connect(this.master); },
  ping(dist, base){
    if(!this.ctx) return; const C=this.ctx, t=this.now()+dist/343;
    const vol=clamp(60/(60+dist),0.05,0.8);
    [[1,1,1.3],[2.74,0.55,0.8],[5.43,0.28,0.45],[8.21,0.12,0.25]].forEach(([m,g0,dec])=>{
      const o=C.createOscillator(), g=C.createGain(); o.type='sine'; o.frequency.value=base*m;
      this.env(g,t,g0*vol,dec); o.connect(g); g.connect(this.master); g.connect(this.echo); o.start(t); o.stop(t+dec+0.05);
    });
  },
  thud(dist, vol0=0.5){
    if(!this.ctx) return; const C=this.ctx, t=this.now()+dist/343;
    const n=this.noise(t,0.15), f=C.createBiquadFilter(); f.type='lowpass'; f.frequency.value=320;
    const g=C.createGain(); this.env(g,t,vol0*clamp(50/(50+dist),0.08,1),0.14);
    n.connect(f); f.connect(g); g.connect(this.master);
  },
  pop(dist){
    if(!this.ctx) return; const C=this.ctx, t=this.now()+dist/343;
    const n=this.noise(t,0.1), f=C.createBiquadFilter(); f.type='highpass'; f.frequency.value=700;
    const g=C.createGain(); this.env(g,t,0.55*clamp(60/(60+dist),0.08,1),0.09);
    n.connect(f); f.connect(g); g.connect(this.master);
  },
  explosion(dist){
    if(!this.ctx) return; const C=this.ctx, t=this.now()+dist/343;
    const vol=clamp(120/(120+dist),0.1,1);
    const n=this.noise(t,1.5), f=C.createBiquadFilter(); f.type='lowpass';
    f.frequency.setValueAtTime(1400,t); f.frequency.exponentialRampToValueAtTime(60,t+1.1);
    const g=C.createGain(); this.env(g,t,1.1*vol,1.3);
    n.connect(f); f.connect(g); g.connect(this.master); g.connect(this.echo);
    const o=C.createOscillator(), og=C.createGain(); o.type='sine';
    o.frequency.setValueAtTime(72,t); o.frequency.exponentialRampToValueAtTime(24,t+0.9);
    this.env(og,t,1.0*vol,1.0); o.connect(og); og.connect(this.master); o.start(t); o.stop(t+1.1);
  },
  beep(){ if(!this.ctx) return; const C=this.ctx,t=this.now();
    const o=C.createOscillator(),g=C.createGain(); o.type='sine'; o.frequency.value=1450;
    this.env(g,t,0.10,0.09); o.connect(g); g.connect(this.master); o.start(t); o.stop(t+0.1); },
  setWind(level){ if(this.windGain) this.windGain.gain.setTargetAtTime(level*0.014, this.now(), 0.4); }
};

/* ============ three setup ============ */
const container = $('game');
const renderer = new THREE.WebGLRenderer({ antialias:true, powerPreference:'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.setSize(innerWidth,innerHeight);
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.12;
renderer.outputColorSpace=THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xdccda6, 140, 1150);
const camera = new THREE.PerspectiveCamera(68, innerWidth/innerHeight, 0.08, 4000);
camera.rotation.order='YXZ';
const PLAYER = new THREE.Vector3(0, 31.35, 16);
camera.position.copy(PLAYER);
scene.add(camera);

const sunDir = new THREE.Vector3(-0.55,0.38,-0.35).normalize();
const sun = new THREE.DirectionalLight(0xffd9a0, 3.1);
sun.position.copy(sunDir).multiplyScalar(600).add(new THREE.Vector3(0,0,-250));
sun.target.position.set(0,0,-250); scene.add(sun.target);
sun.castShadow=true;
sun.shadow.mapSize.set(2048,2048);
sun.shadow.camera.left=-330; sun.shadow.camera.right=330;
sun.shadow.camera.top=330; sun.shadow.camera.bottom=-330;
sun.shadow.camera.near=50; sun.shadow.camera.far=1600;
sun.shadow.bias=-0.0004; sun.shadow.normalBias=1.1;
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xbfd4e6, 0x8a7a5a, 0.85));

/* sky dome */
const sky = new THREE.Mesh(new THREE.SphereGeometry(2400,24,12), new THREE.ShaderMaterial({
  side:THREE.BackSide, depthWrite:false,
  uniforms:{ top:{value:new THREE.Color(0x54779e)}, mid:{value:new THREE.Color(0xc4d3da)},
             bot:{value:new THREE.Color(0xe9d9ae)}, sunDir:{value:sunDir}, sunCol:{value:new THREE.Color(0xffdf9e)} },
  vertexShader:`varying vec3 vW; void main(){ vW=(modelMatrix*vec4(position,1.0)).xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader:`varying vec3 vW; uniform vec3 top,mid,bot,sunDir,sunCol;
    void main(){ vec3 d=normalize(vW); float h=d.y;
      vec3 c = h>0.10 ? mix(mid,top,smoothstep(0.10,0.65,h)) : mix(bot,mid,smoothstep(-0.06,0.10,h));
      float s=max(dot(d,sunDir),0.0);
      c += sunCol*(pow(s,220.0)*1.6 + pow(s,6.0)*0.22);
      gl_FragColor=vec4(c,1.0); }`
}));
scene.add(sky);

/* canvas textures */
function softCircleTexture(){
  const c=document.createElement('canvas'); c.width=c.height=64;
  const g=c.getContext('2d'); const gr=g.createRadialGradient(32,32,2,32,32,32);
  gr.addColorStop(0,'rgba(255,255,255,1)'); gr.addColorStop(0.55,'rgba(255,255,255,0.5)'); gr.addColorStop(1,'rgba(255,255,255,0)');
  g.fillStyle=gr; g.fillRect(0,0,64,64);
  return new THREE.CanvasTexture(c);
}
const softTex = softCircleTexture();
function groundTexture(){
  const c=document.createElement('canvas'); c.width=c.height=256;
  const g=c.getContext('2d'); g.fillStyle='#cfc8bd'; g.fillRect(0,0,256,256);
  for(let i=0;i<9000;i++){
    const v=rand(140,235)|0; g.fillStyle=`rgb(${v},${v-8},${v-26})`;
    g.fillRect(rand(0,256),rand(0,256),rand(1,3),rand(1,3));
  }
  for(let i=0;i<500;i++){ const v=rand(90,140)|0; g.fillStyle=`rgba(${v},${v-4},${v-20},0.7)`; g.fillRect(rand(0,256),rand(0,256),rand(2,6),rand(1,3)); }
  const t=new THREE.CanvasTexture(c);
  t.wrapS=t.wrapT=THREE.RepeatWrapping; t.repeat.set(90,110); t.colorSpace=THREE.SRGBColorSpace;
  return t;
}
function signTexture(txt){
  const c=document.createElement('canvas'); c.width=256; c.height=128;
  const g=c.getContext('2d');
  g.fillStyle='#2c2a24'; g.fillRect(0,0,256,128);
  g.strokeStyle='#e8b34b'; g.lineWidth=6; g.strokeRect(8,8,240,112);
  g.fillStyle='#f2d492'; g.font='900 58px Arial'; g.textAlign='center'; g.textBaseline='middle';
  g.fillText(txt,128,58);
  g.font='700 22px Arial'; g.fillStyle='#b9ac84'; g.fillText('METERS',128,100);
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t;
}

/* clouds */
const clouds=[];
for(let i=0;i<9;i++){
  const m=new THREE.SpriteMaterial({map:softTex,color:0xffffff,transparent:true,opacity:rand(0.25,0.5),depthWrite:false});
  const s=new THREE.Sprite(m);
  s.position.set(rand(-900,900), rand(230,400), rand(-1400,-300));
  s.scale.set(rand(280,560), rand(60,120), 1);
  scene.add(s); clouds.push(s);
}

/* ============ terrain ============ */
{
  const geo=new THREE.PlaneGeometry(1050,1350,190,240);
  geo.rotateX(-Math.PI/2);
  const pos=geo.attributes.position;
  const colors=new Float32Array(pos.count*3);
  const cDirt=new THREE.Color(0x9a8258), cDry=new THREE.Color(0xb59a68), cRock=new THREE.Color(0x7d7468), cGrass=new THREE.Color(0x6d7a4a);
  const tmp=new THREE.Color();
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i), z=pos.getZ(i)-400;
    const h=groundH(x,z);
    pos.setY(i,h);
    const n=vnoise(x*0.03+40,z*0.03+9);
    tmp.copy(cDirt).lerp(cDry,n);
    if(h>16) tmp.lerp(cRock, clamp((h-16)/40,0,1));
    if(n>0.62 && h<14) tmp.lerp(cGrass,(n-0.62)*2.2);
    const v=0.92+vnoise(x*0.35,z*0.35)*0.16;
    colors[i*3]=tmp.r*v; colors[i*3+1]=tmp.g*v; colors[i*3+2]=tmp.b*v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors,3));
  geo.computeVertexNormals();
  const ground=new THREE.Mesh(geo, new THREE.MeshStandardMaterial({map:groundTexture(),vertexColors:true,roughness:1,metalness:0}));
  ground.position.z=-400; ground.receiveShadow=true;
  scene.add(ground);
}

/* distant mountains */
{
  const mat=new THREE.MeshStandardMaterial({color:0x6e7885,roughness:1,flatShading:true});
  const mat2=new THREE.MeshStandardMaterial({color:0x59636c,roughness:1,flatShading:true});
  for(let i=0;i<14;i++){
    const h=rand(200,380), r=rand(180,340);
    const m=new THREE.Mesh(new THREE.ConeGeometry(r,h,9), i%2?mat:mat2);
    m.scale.set(rand(0.85,1.45),1,rand(0.6,1.15));
    m.position.set(-950+i*150+rand(-40,40), h*0.32, rand(-1180,-980));
    m.rotation.y=rand(0,3); scene.add(m);
  }
  [[-520,-500],[560,-420],[-560,-80],[580,60]].forEach(([x,z])=>{
    const h=rand(140,220), r=rand(160,240);
    const m=new THREE.Mesh(new THREE.ConeGeometry(r,h,9), mat2);
    m.scale.set(rand(0.85,1.4),1,rand(0.65,1.1));
    m.position.set(x,h*0.3,z); scene.add(m);
  });
}

/* ============ shared materials ============ */
const M = {
  wood:new THREE.MeshStandardMaterial({color:0x6e5133,roughness:0.92}),
  woodDark:new THREE.MeshStandardMaterial({color:0x4c3822,roughness:0.95}),
  sandbag:new THREE.MeshStandardMaterial({color:0xa08a5c,roughness:1}),
  rock:new THREE.MeshStandardMaterial({color:0x847a6c,roughness:1,flatShading:true}),
  trunk:new THREE.MeshStandardMaterial({color:0x5a4230,roughness:1}),
  pine:new THREE.MeshStandardMaterial({color:0x3d5230,roughness:1,flatShading:true}),
  pine2:new THREE.MeshStandardMaterial({color:0x4a6238,roughness:1,flatShading:true}),
  bush:new THREE.MeshStandardMaterial({color:0x5c6636,roughness:1,flatShading:true}),
  steel:new THREE.MeshStandardMaterial({color:0xb9bec4,roughness:0.38,metalness:0.88}),
  steelDark:new THREE.MeshStandardMaterial({color:0x3c4046,roughness:0.55,metalness:0.7}),
  black:new THREE.MeshStandardMaterial({color:0x1d1d1f,roughness:0.9}),
  red:new THREE.MeshStandardMaterial({color:0xa83226,roughness:0.62,metalness:0.35}),
};
function box(w,h,d,mat,x=0,y=0,z=0,parent){ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat); m.position.set(x,y,z); if(parent)parent.add(m); return m; }
function cyl(rt,rb,h,mat,x=0,y=0,z=0,parent,seg=14){ const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg),mat); m.position.set(x,y,z); if(parent)parent.add(m); return m; }

/* player platform + sandbags */
{
  const g=new THREE.Group(); scene.add(g);
  const deck=box(16,0.5,12,M.wood,0,29.95,20,g); deck.receiveShadow=true; deck.castShadow=true;
  [[-7,15],[7,15],[-7,25],[7,25]].forEach(([x,z])=>{ const l=box(0.5,3,0.5,M.woodDark,x,28.4,z,g); l.castShadow=true; });
  const bagGeo=new THREE.SphereGeometry(0.42,10,8);
  for(let row=0;row<2;row++){
    for(let i=0;i<13;i++){
      const b=new THREE.Mesh(bagGeo,M.sandbag);
      b.scale.set(1.3,0.45,0.85);
      b.position.set(-4.35+i*0.72+(row?0.34:0), 30.40+row*0.34, 14.6);
      b.rotation.set(rand(-0.06,0.06),rand(-0.2,0.2),rand(-0.08,0.08)); b.castShadow=true; b.receiveShadow=true; g.add(b);
    }
  }
  const crate=box(1.2,0.7,0.7,M.woodDark,2.6,30.55,19.5,g); crate.castShadow=true;
  box(1.1,0.5,0.6,M.woodDark,2.6,31.15,19.5,g).castShadow=true;
  const shell=cyl(0.09,0.09,0.5,M.steelDark,3.1,31.75,19.5,g);
  cyl(0.32,0.32,0.95,M.red,-2.8,30.68,20.5,g).castShadow=true; // decor barrel (no collider)
}

/* scatter: rocks, trees, bushes */
{
  const rockGeo=new THREE.DodecahedronGeometry(1,0);
  for(let i=0;i<80;i++){
    const x=(Math.random()<0.5?-1:1)*rand(14,240), z=rand(-830,30), s=rand(0.4,2.6);
    const m=new THREE.Mesh(rockGeo,M.rock);
    m.scale.set(s*rand(0.7,1.4),s*rand(0.5,0.9),s*rand(0.7,1.3));
    m.position.set(x,groundH(x,z)+s*0.25,z);
    m.rotation.set(rand(0,3),rand(0,3),rand(0,3));
    m.castShadow=m.receiveShadow=true; scene.add(m);
  }
  function pine(x,z,s){
    const g=new THREE.Group(); g.position.set(x,groundH(x,z),z); scene.add(g);
    cyl(0.09*s,0.14*s,1.6*s,M.trunk,0,0.8*s,0,g).castShadow=true;
    [[1.5,2.6,2.4],[1.15,2.2,3.6],[0.75,1.8,4.7]].forEach(([r,h,y],i)=>{
      const c=new THREE.Mesh(new THREE.ConeGeometry(r*s,h*s,8), i%2?M.pine2:M.pine);
      c.position.y=y*s; c.castShadow=true; g.add(c);
    });
    g.rotation.y=rand(0,3);
  }
  for(let i=0;i<42;i++){
    const x=(Math.random()<0.5?-1:1)*rand(65,280), z=rand(-860,40);
    pine(x,z,rand(0.9,1.9));
  }
  const bushGeo=new THREE.IcosahedronGeometry(1,0);
  for(let i=0;i<70;i++){
    const x=(Math.random()<0.5?-1:1)*rand(20,170), z=rand(-800,25), s=rand(0.5,1.5);
    const m=new THREE.Mesh(bushGeo,M.bush);
    m.scale.set(s,s*0.62,s);
    m.position.set(x,groundH(x,z)+s*0.35,z);
    m.rotation.y=rand(0,3); m.castShadow=true; scene.add(m);
  }
}

/* watchtower, power poles, wind flags, distance signs */
const flags=[];
{
  const tw=new THREE.Group(); tw.position.set(20,groundH(20,-420),-420); scene.add(tw);
  [[-1.4,-1.4],[1.4,-1.4],[-1.4,1.4],[1.4,1.4]].forEach(([x,z])=>{
    const l=cyl(0.09,0.11,7,M.woodDark,x,3.5,z,tw); l.castShadow=true;
  });
  box(3.6,0.25,3.6,M.wood,0,6.1,0,tw).castShadow=true;
  box(3.0,2.2,3.0,M.woodDark,0,7.4,0,tw).castShadow=true;
  const roof=new THREE.Mesh(new THREE.ConeGeometry(2.8,1.1,4),M.steelDark);
  roof.position.y=9.1; roof.rotation.y=Math.PI/4; roof.castShadow=true; tw.add(roof);

  const poleTops=[];
  for(let z=-80; z>=-700; z-=124){
    const x=38, y=groundH(x,z);
    cyl(0.07,0.1,9,M.woodDark,x,y+4.5,z,scene).castShadow=true;
    box(2.2,0.12,0.12,M.woodDark,x,y+8.6,z,scene);
    poleTops.push(new THREE.Vector3(x,y+8.6,z));
  }
  const wireMat=new THREE.LineBasicMaterial({color:0x141414,transparent:true,opacity:0.55});
  for(let i=0;i<poleTops.length-1;i++){
    [-0.9,0.9].forEach(off=>{
      const a=poleTops[i].clone(); a.x+=off;
      const b=poleTops[i+1].clone(); b.x+=off;
      const mid=a.clone().lerp(b,0.5); mid.y-=1.1;
      const geo=new THREE.BufferGeometry().setFromPoints([a,mid,b]);
      scene.add(new THREE.Line(geo,wireMat));
    });
  }
  function windFlag(x,z){
    const g=new THREE.Group(); g.position.set(x,groundH(x,z),z); scene.add(g);
    cyl(0.03,0.04,3.2,M.steelDark,0,1.6,0,g);
    const fg=new THREE.Group(); fg.position.y=3.0; g.add(fg);
    const cloth=new THREE.Mesh(new THREE.PlaneGeometry(1.25,0.34), new THREE.MeshStandardMaterial({color:0xff7b24,side:THREE.DoubleSide,roughness:0.8}));
    cloth.position.x=0.65; fg.add(cloth);
    flags.push({fg,cloth,phase:rand(0,6)});
  }
  windFlag(-7,-180); windFlag(7,-180); windFlag(-7,-420); windFlag(7,-420);

  for(let d=100; d<=800; d+=100){
    const x=9, z=-d, y=groundH(x,z);
    const g=new THREE.Group(); g.position.set(x,y,z); scene.add(g);
    cyl(0.04,0.05,1.5,M.woodDark,-0.55,0.75,0,g); cyl(0.04,0.05,1.5,M.woodDark,0.55,0.75,0,g);
    const board=new THREE.Mesh(new THREE.PlaneGeometry(1.7,0.85), new THREE.MeshStandardMaterial({map:signTexture(String(d)),roughness:0.85}));
    board.position.y=1.45; g.add(board);
  }
}

/* ============ rifle viewmodel ============ */
const rifle=new THREE.Group();
let boltGroup, muzzleTip;
const RIFLE_BASE={z:-0.60};
{
  const metal=new THREE.MeshStandardMaterial({color:0x454b51,roughness:0.38,metalness:0.75});
  const poly=new THREE.MeshStandardMaterial({color:0x574f42,roughness:0.85,metalness:0.1});
  const dark=new THREE.MeshStandardMaterial({color:0x32373b,roughness:0.32,metalness:0.85});
  function rb(w,h,d,mat,x,y,z,parent=rifle){ const m=box(w,h,d,mat,x,y,z,parent); return m; }
  rb(0.055,0.075,0.34,metal,0,0,-0.05);                       // receiver
  const barrel=cyl(0.013,0.013,0.52,dark,0,0.02,-0.44); barrel.rotation.x=Math.PI/2; rifle.add(barrel);
  const brake=cyl(0.021,0.021,0.08,dark,0,0.02,-0.71); brake.rotation.x=Math.PI/2; rifle.add(brake);
  rb(0.05,0.062,0.32,poly,0,0.002,-0.30);                     // handguard
  const stock=rb(0.045,0.115,0.30,poly,0,-0.025,0.24); stock.rotation.x=0.10;
  rb(0.048,0.13,0.05,poly,0,-0.045,0.40).rotation.x=0.10;     // buttpad
  const grip=rb(0.04,0.115,0.06,poly,0,-0.09,0.10); grip.rotation.x=0.38;
  const mag=rb(0.04,0.135,0.075,metal,0,-0.095,-0.12); mag.rotation.x=-0.14;
  // scope
  const scopeG=new THREE.Group(); scopeG.position.set(0,0.092,-0.02); rifle.add(scopeG);
  const tube=cyl(0.021,0.021,0.21,dark,0,0,0,scopeG); tube.rotation.x=Math.PI/2;
  const obj=cyl(0.033,0.028,0.075,dark,0,0,-0.13,scopeG); obj.rotation.x=Math.PI/2;
  const oc=cyl(0.027,0.030,0.055,dark,0,0,0.12,scopeG); oc.rotation.x=Math.PI/2;
  const glass=new THREE.Mesh(new THREE.CircleGeometry(0.027,20),
    new THREE.MeshStandardMaterial({color:0x0a1a2c,emissive:0x1d4a73,emissiveIntensity:0.55,roughness:0.12,metalness:0.2}));
  glass.position.z=-0.169; glass.rotation.y=Math.PI; scopeG.add(glass);
  cyl(0.015,0.015,0.025,metal,0,0.03,-0.02,scopeG);
  const tur=cyl(0.015,0.015,0.025,metal,0.03,0.005,0.02,scopeG); tur.rotation.z=Math.PI/2;
  rb(0.03,0.045,0.03,metal,0,-0.038,-0.07,scopeG);
  rb(0.03,0.045,0.03,metal,0,-0.038,0.07,scopeG);
  // bolt handle
  boltGroup=new THREE.Group(); boltGroup.position.set(0.04,0.025,0.09); rifle.add(boltGroup);
  const arm=cyl(0.007,0.007,0.075,metal,0.032,-0.018,0,boltGroup); arm.rotation.z=0.9;
  const knob=new THREE.Mesh(new THREE.SphereGeometry(0.017,12,10),poly);
  knob.position.set(0.06,-0.038,0); boltGroup.add(knob);
  // bipod
  [-1,1].forEach(s=>{
    const legG=new THREE.Group(); legG.position.set(s*0.028,-0.035,-0.40); rifle.add(legG);
    const leg=cyl(0.006,0.005,0.26,dark,0,-0.11,0,legG);
    legG.rotation.x=0.55; legG.rotation.z=s*0.28;
  });
  muzzleTip=new THREE.Object3D(); muzzleTip.position.set(0,0.02,-0.76); rifle.add(muzzleTip);
  rifle.position.set(0.26,-0.24,RIFLE_BASE.z);
  rifle.rotation.y=-0.015;
  camera.add(rifle);
  const fill=new THREE.PointLight(0xfff0d8,0.55,6,2); fill.position.set(0.06,0.14,0.1); camera.add(fill);
}
const procRifle=new THREE.Group();
[...rifle.children].forEach(c=>procRifle.add(c));
rifle.add(procRifle);
/* muzzle flash (world-space) */
const flashGroup=new THREE.Group(); flashGroup.visible=false; scene.add(flashGroup);
{
  const c=document.createElement('canvas'); c.width=c.height=128;
  const g=c.getContext('2d');
  const gr=g.createRadialGradient(64,64,2,64,64,64);
  gr.addColorStop(0,'rgba(255,240,200,1)'); gr.addColorStop(0.35,'rgba(255,170,60,0.85)'); gr.addColorStop(1,'rgba(255,120,30,0)');
  g.fillStyle=gr;
  for(let i=0;i<6;i++){ const a=i*Math.PI/3+0.4; g.save(); g.translate(64,64); g.rotate(a); g.beginPath(); g.ellipse(34,0,36,9,0,0,Math.PI*2); g.fill(); g.restore(); }
  g.beginPath(); g.arc(64,64,26,0,Math.PI*2); g.fill();
  const tex=new THREE.CanvasTexture(c);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
  sp.scale.set(0.9,0.9,1); flashGroup.add(sp);
}
const flashLight=new THREE.PointLight(0xffb45c,0,40,2); scene.add(flashLight);
let flashT=0;

/* tracer */
const tracerGeo=new THREE.CylinderGeometry(0.012,0.004,1.6,6,1,true);
const tracerMat=new THREE.MeshBasicMaterial({color:0xffcf7a,transparent:true,opacity:0.85,blending:THREE.AdditiveBlending,depthWrite:false});
/* ============ real GLB models (Sketchfab CC-BY) with procedural fallback ============ */
const EMBEDDED_MODELS = globalThis.EMBEDDED_MODELS || null;
const gltfLoader = new GLTFLoader();
const animMixers = [];
let soldierTemplate = null;
let soldierReady = false;
function glbArrayBuffer(name){
  const b64 = EMBEDDED_MODELS && EMBEDDED_MODELS[name];
  if(!b64) return null;
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
  return bytes.buffer;
}
function loadGLB(name){
  const buf = glbArrayBuffer(name);
  if(buf) return new Promise((res,rej)=>gltfLoader.parse(buf,'',(gg)=>res(gg),(e)=>rej(e)));
  return gltfLoader.loadAsync('models/'+name+'.glb');
}
function fitHolder(inner, opts){
  const holder=new THREE.Group(); holder.add(inner);
  holder.updateMatrixWorld(true);
  inner.traverse(o=>{ if(o.isSkinnedMesh){ o.frustumCulled=false; try{ o.computeBoundingBox(); }catch(e){} } });
  holder.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(holder,true);
  const size=box.getSize(new THREE.Vector3()); const ctr=box.getCenter(new THREE.Vector3());
  const dims={x:size.x,y:size.y,z:size.z};
  const sc=(opts.target)/(dims[opts.axis]||1);
  inner.scale.setScalar(sc);
  inner.position.set(-ctr.x*sc, -(opts.ground?box.min.y:ctr.y)*sc, -ctr.z*sc);
  holder.userData.fitSize=new THREE.Vector3(size.x*sc,size.y*sc,size.z*sc);
  return holder;
}
function shadowify(obj,cast){
  obj.traverse(o=>{ if(o.isMesh){ o.castShadow=cast; o.receiveShadow=false; } });
}
const BONE_RE={upLegL:/LeftUpLeg/,legL:/LeftLeg_/,footL:/LeftFoot/,armL:/LeftArm_/,foreL:/LeftForeArm/,upLegR:/RightUpLeg/,legR:/RightLeg_/,footR:/RightFoot/,armR:/RightArm_/,foreR:/RightForeArm/,spine:/Spine_02/};
const _bq1=new THREE.Quaternion(), _bq2=new THREE.Quaternion(), _bq3=new THREE.Quaternion();
const _bv1=new THREE.Vector3(), _bv2=new THREE.Vector3(), _bvX=new THREE.Vector3(1,0,0);
function boneRotX(bone,base,rx){
  if(!bone||!base) return;
  _bq3.setFromAxisAngle(_bvX,rx||0);
  bone.quaternion.copy(base).multiply(_bq3);
}
function boneAim(fig,bone,base,dx,dy,dz){
  if(!bone||!base||!bone.parent) return;
  bone.quaternion.copy(base); bone.updateWorldMatrix(true,false);
  fig.group.getWorldQuaternion(_bq1);
  bone.parent.getWorldQuaternion(_bq2);
  _bv1.set(dx,dy,dz).normalize().applyQuaternion(_bq1).applyQuaternion(_bq3.copy(_bq2).invert());
  _bv2.set(0,1,0).applyQuaternion(base).normalize();
  bone.quaternion.setFromUnitVectors(_bv2,_bv1).multiply(base);
}
function poseRealSoldier(fig,mode,phase){
  const B=fig.bones, Q=fig.baseQ; if(!B||!B.upLegL) return;
  if(mode==='run'){
    const sn=Math.sin(phase), cs=Math.cos(phase);
    boneRotX(B.upLegL,Q.upLegL, sn*0.85); boneRotX(B.upLegR,Q.upLegR,-sn*0.85);
    boneRotX(B.legL,Q.legL, -Math.max(0,-cs)*0.9-0.08); boneRotX(B.legR,Q.legR, -Math.max(0,cs)*0.9-0.08);
    boneRotX(B.footL,Q.footL, sn*0.25); boneRotX(B.footR,Q.footR,-sn*0.25);
    boneAim(fig,B.armL,Q.armL,-0.20,-0.92,-0.55*sn); boneAim(fig,B.armR,Q.armR,0.20,-0.92,0.55*sn);
    boneAim(fig,B.foreL,Q.foreL,-0.12,-0.88,0.30-0.45*sn); boneAim(fig,B.foreR,Q.foreR,0.12,-0.88,0.30+0.45*sn);
    boneRotX(B.spine,Q.spine,0.10);
  } else {
    boneAim(fig,B.armL,Q.armL,-0.28,-0.18,0.94); boneAim(fig,B.armR,Q.armR,0.32,-0.55,0.70);
    boneAim(fig,B.foreL,Q.foreL,-0.08,0.02,1.0); boneAim(fig,B.foreR,Q.foreR,0.18,-0.05,0.95);
    boneRotX(B.spine,Q.spine,0.06);
  }
}
function makeRealSoldierFigure(){
  const clone=SkeletonUtils.clone(soldierTemplate.scene);
  clone.traverse(o=>{ if(o.isMesh){ o.castShadow=true; o.receiveShadow=false; o.frustumCulled=false; } });
  const holder=fitHolder(clone,{target:1.85,axis:'y',ground:true});
  const B={};
  clone.traverse(o=>{ if(o.isBone){ for(const k in BONE_RE) if(BONE_RE[k].test(o.name)) B[k]=o; } });
  const Q={}; for(const k in B) Q[k]=B[k].quaternion.clone();
  return {group:holder, inner:clone, bones:B, baseQ:Q, isReal:true, torsoG:null, legL:null, legR:null, armL:null, armR:null};
}
function makePropRifle(){
  const g=new THREE.Group();
  box(0.055,0.09,0.62,M.steelDark,0,0,0.05,g);
  const barrel=cyl(0.013,0.013,0.42,M.steelDark,0,0.03,0.52,g); barrel.rotation.x=Math.PI/2;
  box(0.05,0.13,0.20,M.black,0,-0.03,-0.30,g);
  const mag=box(0.04,0.13,0.07,M.steelDark,0,-0.09,0.10,g); mag.rotation.x=-0.15;
  g.traverse(o=>{ if(o.isMesh) o.castShadow=true; });
  return g;
}
function swapSilhouetteReal(t){
  const fig=makeRealSoldierFigure();
  t.group.remove(t.fig.group);
  t.fig=fig; t.group.add(fig.group);
  const rp=makePropRifle(); rp.position.set(0.10,1.42,0.30); fig.group.add(rp);
  poseRealSoldier(fig,'aim',0);
}
function swapRunnerReal(t){
  const fig=makeRealSoldierFigure();
  t.group.remove(t.fig.group);
  t.fig=fig; t.group.add(fig.group);
  poseRealSoldier(fig,'run',t.phase||0);
}
loadGLB('soldier').then(g=>{
  soldierTemplate=g; soldierReady=true;
  for(const t of targets){
    if(t.type==='silhouette' && t.fig && !t.fig.isReal) swapSilhouetteReal(t);
    else if(t.type==='runner' && t.fig && !t.fig.isReal) swapRunnerReal(t);
  }
}).catch(()=>{});
loadGLB('rifle').then(g=>{
  const holder=fitHolder(g.scene,{target:1.18,axis:'x',ground:false});
  shadowify(holder,false);
  holder.traverse(o=>{ o.frustumCulled=false; });
  holder.rotation.y=Math.PI/2;
  holder.position.set(0,-0.005,-0.16);
  procRifle.visible=false;
  rifle.add(holder);
}).catch(()=>{});
loadGLB('truck').then(g=>{
  const holder=fitHolder(g.scene,{target:6.1,axis:'z',ground:true});
  shadowify(holder,true);
  holder.rotation.y=Math.PI/2;
  [...truck.group.children].forEach(c=>{ c.visible=false; });
  truck.group.add(holder);
  if(truckCollider) truckCollider.local.set(1.75,1.82,0.38);
}).catch(()=>{});
loadGLB('heli').then(g=>{
  const kill=[];
  g.scene.traverse(o=>{ if(o.isMesh && !(o.name||'').toLowerCase().includes('chopper')) kill.push(o); });
  kill.forEach(o=>{ if(o.parent) o.parent.remove(o); });
  const holder=fitHolder(g.scene,{target:12.5,axis:'z',ground:false});
  shadowify(holder,false);
  holder.rotation.y=-Math.PI/2;
  [...heli.group.children].forEach(c=>{ c.visible=false; });
  heli.group.add(holder);
  if(g.animations && g.animations[0]){
    let clip=g.animations[0];
    try{
      const names=new Set(); holder.traverse(o=>{ if(o.name) names.add(o.name); });
      const filt=clip.tracks.filter(tr=>names.has(tr.name.split('.')[0]));
      if(filt.length && filt.length<clip.tracks.length){ clip=clip.clone(); clip.tracks=filt; }
    }catch(e){}
    const mx=new THREE.AnimationMixer(holder);
    const act=mx.clipAction(clip); act.setLoop(THREE.LoopRepeat,Infinity); act.play();
    animMixers.push(mx);
  }
}).catch(()=>{});


/* ============ targets ============ */
const targets=[];
function regTarget(t){ t.alive=true; t.down=false; t.timer=0; t.group.userData.t=t; targets.push(t); return t; }
function addCollider(t, lx,ly,lz, r){
  const c=new THREE.Vector3(t.group.position.x+lx, t.group.position.y+ly, t.group.position.z+lz);
  t.colliders.push({c, r, local:new THREE.Vector3(lx,ly,lz), target:t});
}
function makePlate(x,z,r){
  const gy=groundH(x,z);
  const g=new THREE.Group(); g.position.set(x,gy,z); scene.add(g);
  [-0.3,0.3].forEach(lx=>{ const leg=box(0.06,0.8,0.06,M.steelDark,lx,0.4,-0.08,g); leg.rotation.x=0.18; leg.castShadow=true; });
  box(0.85,0.07,0.3,M.steelDark,0,0.035,0.02,g).castShadow=true;
  const disc=new THREE.Mesh(new THREE.CylinderGeometry(r,r,0.035,28),M.steel);
  disc.rotation.x=Math.PI/2; disc.position.set(0,1.05,0); disc.castShadow=true; g.add(disc);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(r*0.62,0.014,8,28), new THREE.MeshStandardMaterial({color:0xc84a2a,roughness:0.6}));
  ring.position.set(0,1.05,0.022); g.add(ring);
  const t={type:'plate',name:'Steel Plate',group:g,colliders:[],respawn:4,baseFreq:Math.round(1500/r*0.35)};
  addCollider(t,0,1.05,0,r*0.98);
  return regTarget(t);
}
/* articulated soldier figure (helmet, vest, backpack, swinging limbs) */
function makeSoldierFigure(){
  const g=new THREE.Group();
  const camo=new THREE.MeshStandardMaterial({color:0x4c5a3a,roughness:0.95});
  const dark=new THREE.MeshStandardMaterial({color:0x2e332a,roughness:0.95});
  const skin=new THREE.MeshStandardMaterial({color:0xc9a07a,roughness:0.8});
  function limb(w,h,d,mat,x,y,z,parent){ const m=box(w,h,d,mat,x,y,z,parent); m.castShadow=true; return m; }
  function makeLeg(side){
    const hip=new THREE.Group(); hip.position.set(side*0.11,0.95,0); g.add(hip);
    limb(0.15,0.50,0.17,camo,0,-0.25,0,hip);
    limb(0.13,0.45,0.15,camo,0,-0.68,0.01,hip);
    limb(0.14,0.09,0.27,dark,0,-0.92,0.05,hip);
    return hip;
  }
  const legL=makeLeg(-1), legR=makeLeg(1);
  const torsoG=new THREE.Group(); torsoG.position.y=0.95; g.add(torsoG);
  limb(0.46,0.64,0.27,camo,0,0.34,0,torsoG);
  limb(0.40,0.42,0.10,dark,0,0.36,0.17,torsoG);          // vest (front = +Z)
  limb(0.36,0.44,0.14,dark,0,0.38,-0.21,torsoG);          // backpack
  function makeArm(side){
    const sh=new THREE.Group(); sh.position.set(side*0.30,0.57,0); torsoG.add(sh);
    limb(0.12,0.34,0.13,camo,0,-0.17,0,sh);
    const fo=limb(0.11,0.32,0.12,camo,0,-0.40,0.09,sh); fo.rotation.x=-0.7;
    return sh;
  }
  const armL=makeArm(-1), armR=makeArm(1);
  const headY=0.78;
  const head=new THREE.Mesh(new THREE.SphereGeometry(0.135,14,12),skin);
  head.position.y=headY; head.castShadow=true; torsoG.add(head);
  const helmet=new THREE.Mesh(new THREE.SphereGeometry(0.168,14,10,0,Math.PI*2,0,Math.PI*0.55),camo);
  helmet.position.y=headY+0.02; helmet.castShadow=true; torsoG.add(helmet);
  cyl(0.185,0.20,0.03,camo,0,headY+0.045,0,torsoG,16);
  return {group:g, torsoG, legL, legR, armL, armR};
}
function makeSilhouette(x,z){
  const gy=groundH(x,z);
  const g=new THREE.Group(); g.position.set(x,gy,z); scene.add(g);
  const fig=makeSoldierFigure(); g.add(fig.group);
  fig.legL.rotation.x=0.07; fig.legR.rotation.x=-0.05;
  fig.legL.rotation.z=0.05; fig.legR.rotation.z=-0.05;
  fig.armL.rotation.x=-1.0; fig.armR.rotation.x=-1.0;   // aiming pose
  const rp=new THREE.Group(); rp.position.set(0.13,0.47,0.36); fig.torsoG.add(rp);
  box(0.05,0.08,0.44,M.steelDark,0,0,0,rp).castShadow=true;
  const rb2=cyl(0.011,0.011,0.30,M.steelDark,0,0.015,0.36,rp); rb2.rotation.x=Math.PI/2;
  box(0.045,0.10,0.16,M.black,0,-0.03,-0.28,rp);
  const t={type:'silhouette',name:'Soldier',group:g,fig,colliders:[],respawn:5,fall:0};
  addCollider(t,0,1.29,0,0.42); addCollider(t,0,1.73,0,0.19);
  return regTarget(t);
}
function makeBalloon(x,z,color){
  const gy=groundH(x,z);
  const g=new THREE.Group(); g.position.set(x,gy,z); scene.add(g);
  cyl(0.035,0.045,2.2,M.steelDark,0,1.1,0,g).castShadow=true;
  box(0.5,0.06,0.06,M.steelDark,0,2.2,0,g);
  const b=new THREE.Mesh(new THREE.SphereGeometry(0.30,20,16), new THREE.MeshStandardMaterial({color,roughness:0.22,metalness:0.05}));
  b.scale.y=1.18; b.position.y=2.32; b.castShadow=true; g.add(b);
  const t={type:'balloon',name:'Balloon',group:g,colliders:[],respawn:6,mesh:b,color};
  addCollider(t,0,2.32,0,0.36);
  return regTarget(t);
}
function makeBarrel(x,z){
  const gy=groundH(x,z);
  const g=new THREE.Group(); g.position.set(x,gy,z); scene.add(g);
  const body=cyl(0.32,0.32,0.95,M.red,0,0.475,0,g,20); body.castShadow=true;
  [0.28,0.68].forEach(y=>{
    const rib=new THREE.Mesh(new THREE.TorusGeometry(0.325,0.018,8,24),M.steelDark);
    rib.rotation.x=Math.PI/2; rib.position.y=y; g.add(rib);
  });
  const t={type:'barrel',name:'Fuel Barrel',group:g,colliders:[],respawn:25};
  addCollider(t,0,0.5,0,0.56);
  return regTarget(t);
}
makePlate(-2,-100,0.35); makePlate(-3.5,-200,0.30); makePlate(7,-292,0.30);
makePlate(-4,-450,0.28); makePlate(0,-650,0.30); makePlate(-3,-760,0.34);
makeSilhouette(2.5,-150); makeSilhouette(3,-250); makeSilhouette(-2,-350);
makeSilhouette(4,-550); makeSilhouette(-3,-700);
makeBalloon(-4,-255,0xd23b2e); makeBalloon(-5,-180,0x37a24b);
makeBalloon(3.5,-480,0x2f6fd6); makeBalloon(-2,-600,0xe08a1e);
makeBarrel(4.5,-205); makeBarrel(5.35,-203.4); makeBarrel(-4,-380);
makeBarrel(3,-520); makeBarrel(3.85,-518.4);

/* moving truck */
const truck={ group:new THREE.Group(), speed:0, dir:1, crashed:false, crashT:0, x:-28, z:-300, smokeT:0 };
let truckCollider;
const truckWheels=[];
{
  const g=truck.group; g.position.set(truck.x,groundH(truck.x,-300),-300); scene.add(g);
  const olive=new THREE.MeshStandardMaterial({color:0x55603f,roughness:0.8,metalness:0.25});
  box(4.4,0.55,1.9,olive,-0.7,1.08,0,g).castShadow=true;                  // bed
  box(4.4,0.5,0.08,olive,-0.7,1.55,0.95,g); box(4.4,0.5,0.08,olive,-0.7,1.55,-0.95,g);
  box(1.7,0.95,1.85,olive,1.85,1.28,0,g).castShadow=true;                 // cab
  const shield=box(0.06,0.55,1.6,new THREE.MeshStandardMaterial({color:0x223848,roughness:0.12,metalness:0.4}),2.62,1.5,0,g);
  shield.rotation.z=-0.18;
  const driverMat=new THREE.MeshStandardMaterial({color:0x222222,roughness:0.9});
  const torso=box(0.34,0.5,0.3,driverMat,1.95,1.55,0.48,g);
  const head=new THREE.Mesh(new THREE.SphereGeometry(0.16,12,10),driverMat);
  head.position.set(1.95,1.95,0.48); g.add(head);
  const wheelGeo=new THREE.CylinderGeometry(0.44,0.44,0.28,18);
  const wheelMat=new THREE.MeshStandardMaterial({color:0x17181a,roughness:0.95});
  [[1.85,1.0],[1.85,-1.0],[-1.9,1.0],[-1.9,-1.0],[-0.6,1.0],[-0.6,-1.0]].forEach(([x,z])=>{
    const wg=new THREE.Group(); wg.position.set(x,0.44,z); g.add(wg); truckWheels.push(wg);
    const w=new THREE.Mesh(wheelGeo,wheelMat);
    w.rotation.x=Math.PI/2; w.castShadow=true; wg.add(w);
    box(0.8,0.13,0.1,M.steelDark,0,0,(z>0?0.16:-0.16),wg);   // spoke so spin is visible
  });
  truckCollider={ c:new THREE.Vector3(), r:0.42, local:new THREE.Vector3(1.95,1.78,0.48), isTruck:true };
  const t={type:'truck',name:'Truck Driver',group:g,colliders:[truckCollider],respawn:999};
  truck.target=t; regTarget(t);
}
function updateTruck(dt,tNow){
  if(!truck.crashed){
    truck.x += truck.dir * 7.5 * dt;
    if(truck.x>30){ truck.dir=-1; } if(truck.x<-30){ truck.dir=1; }
  } else {
    truck.crashT+=dt;
    if(truck.smokeT>0){ truck.smokeT-=dt; if(Math.random()<0.35) spawnBurst(truck.group.localToWorld(new THREE.Vector3(2.4,1.9,0)),{count:2,color:0x555555,size:1.6,speed:1.2,life:1.6,grav:-1.2}); }
  }
  if(!truck.crashed) truckWheels.forEach(w=>{ w.rotation.z -= truck.dir*7.5*dt/0.44; });
  truck.group.position.set(truck.x, groundH(truck.x,truck.z), truck.z);
  truck.group.rotation.y = truck.dir>0 ? 0 : Math.PI;
  truck.group.rotation.z = truck.crashed ? lerp(truck.group.rotation.z, 0.055, dt*3) : 0;
  truck.group.updateMatrixWorld();
  truckCollider.c.copy(truck.group.localToWorld(truckCollider.local.clone()));
}

/* ============ running infantry targets (animated limbs) ============ */
const runners=[];
let runnerSpawnT=3;
function spawnRunner(){
  const z = Math.random()<0.5 ? -250 : -420;
  const dir = Math.random()<0.5 ? 1 : -1;
  const g=new THREE.Group();
  const fig=soldierReady? makeRealSoldierFigure() : makeSoldierFigure(); g.add(fig.group);
  g.position.set(dir*-40, groundH(dir*-40,z), z);
  g.rotation.y = dir>0 ? Math.PI/2 : -Math.PI/2;
  scene.add(g);
  const t={type:'runner',name:'Runner',group:g,fig,colliders:[],respawn:999,fall:0,down:false,alive:true,dir,z,phase:rand(0,6),speed:rand(5.5,7.5)};
  t.cTorso={c:new THREE.Vector3(),r:0.42}; t.cHead={c:new THREE.Vector3(),r:0.19};
  t.colliders=[t.cTorso,t.cHead];
  regTarget(t); runners.push(t);
  return t;
}
function removeRunner(r){
  scene.remove(r.group);
  const ix=targets.indexOf(r); if(ix>=0) targets.splice(ix,1);
  const ir=runners.indexOf(r); if(ir>=0) runners.splice(ir,1);
}
function updateRunners(dt){
  if(state==='playing'){
    runnerSpawnT-=dt;
    if(runnerSpawnT<=0 && runners.filter(r=>!r.down).length<2){ spawnRunner(); runnerSpawnT=rand(5,9); }
  }
  for(let i=runners.length-1;i>=0;i--){
    const r=runners[i];
    if(r.down){
      r.fall=Math.min(1,(r.fall||0)+dt/0.4);
      r.fig.group.rotation.x=-1.5*easeOutBack(r.fall);
      r.timer-=dt;
      if(r.timer<=0) removeRunner(r);
      continue;
    }
    r.group.position.x += r.dir*r.speed*dt;
    if(Math.abs(r.group.position.x)>58){ removeRunner(r); continue; }
    r.phase += dt*r.speed*1.9;
    if(r.fig.isReal){ poseRealSoldier(r.fig,'run',r.phase); }
    else {
      const s=Math.sin(r.phase);
      r.fig.legL.rotation.x=s*0.75; r.fig.legR.rotation.x=-s*0.75;
      r.fig.armL.rotation.x=-s*0.85; r.fig.armR.rotation.x=s*0.85;
      r.fig.torsoG.rotation.x=0.14;
    }
    r.fig.group.position.y=Math.abs(Math.cos(r.phase))*0.07;
    r.group.updateMatrixWorld();
    r.cTorso.c.copy(r.group.localToWorld(new THREE.Vector3(0,1.29,0)));
    r.cHead.c.copy(r.group.localToWorld(new THREE.Vector3(0,1.73,0)));
  }
}

/* ============ helicopter flyby (rotors animated) ============ */
const heli={group:new THREE.Group(), active:false, next:16, x:0, dir:1, t:0};
let heliRotor, heliTailRotor;
{
  const g=heli.group; g.visible=false; scene.add(g);
  const bodyMat=new THREE.MeshStandardMaterial({color:0x3a4238,roughness:0.55,metalness:0.4});
  const body=new THREE.Mesh(new THREE.CapsuleGeometry(0.95,3.2,6,14),bodyMat);
  body.rotation.z=Math.PI/2; body.castShadow=true; g.add(body);
  const glass=new THREE.Mesh(new THREE.SphereGeometry(0.85,16,12),new THREE.MeshStandardMaterial({color:0x1a2c3c,roughness:0.15,metalness:0.5}));
  glass.scale.set(1.3,0.85,0.9); glass.position.set(2.2,0.1,0); g.add(glass);
  const boom=cyl(0.16,0.30,4.6,bodyMat,-4.2,0.25,0,g); boom.rotation.z=Math.PI/2-0.06;
  box(0.5,1.5,0.12,bodyMat,-6.4,0.7,0,g);
  box(0.9,0.3,1.6,bodyMat,-6.2,0.35,0,g);
  heliTailRotor=new THREE.Group(); heliTailRotor.position.set(-6.45,0.75,0.12); g.add(heliTailRotor);
  box(0.06,1.5,0.04,M.steelDark,0,0,0,heliTailRotor);
  heliRotor=new THREE.Group(); heliRotor.position.set(0.2,1.15,0); g.add(heliRotor);
  box(8.6,0.05,0.32,M.steelDark,0,0,0,heliRotor);
  box(0.32,0.05,8.6,M.steelDark,0,0,0,heliRotor);
  cyl(0.28,0.34,0.5,M.steelDark,0.2,0.95,0,g);
  [-1,1].forEach(s=>{ const sk=cyl(0.05,0.05,3.4,M.steelDark,0.4,-1.35,s*0.95,g); sk.rotation.z=Math.PI/2; });
}
function updateHeli(dt){
  if(!heli.active){
    heli.next-=dt;
    if(heli.next<=0 && state==='playing'){
      heli.active=true; heli.t=0;
      heli.dir=Math.random()<0.5?1:-1;
      heli.x=heli.dir*-680;
      heli.group.visible=true;
      heli.group.rotation.y=heli.dir>0?0:Math.PI;
    }
    return;
  }
  heli.t+=dt; heli.x+=heli.dir*46*dt;
  heli.group.position.set(heli.x, 115+Math.sin(heli.t*0.9)*4, -520+Math.sin(heli.t*0.4)*15);
  if(heliRotor) heliRotor.rotation.y+=dt*24;
  if(heliTailRotor) heliTailRotor.rotation.z+=dt*30;
  heli.group.rotation.z=heli.dir>0?-0.06:0.06;
  if(Math.abs(heli.x)>720){ heli.active=false; heli.group.visible=false; heli.next=rand(25,45); }
}

/* ============ particle effects ============ */
const effects=[];
function spawnBurst(pos,{count=14,color=0xcbb28a,size=0.7,speed=3,life=0.7,grav=2,additive=false}={}){
  const geo=new THREE.BufferGeometry();
  const p=new Float32Array(count*3), v=[];
  for(let i=0;i<count;i++){
    p[i*3]=pos.x; p[i*3+1]=pos.y; p[i*3+2]=pos.z;
    const th=rand(0,Math.PI*2), ph=rand(-0.4,1.2), sp=rand(speed*0.3,speed);
    v.push(new THREE.Vector3(Math.cos(th)*Math.cos(ph)*sp, Math.sin(ph)*sp+speed*0.25, Math.sin(th)*Math.cos(ph)*sp));
  }
  geo.setAttribute('position', new THREE.BufferAttribute(p,3));
  const mat=new THREE.PointsMaterial({map:softTex,color,size,transparent:true,opacity:1,depthWrite:false,sizeAttenuation:true,
    blending:additive?THREE.AdditiveBlending:THREE.NormalBlending});
  const pts=new THREE.Points(geo,mat); pts.frustumCulled=false; scene.add(pts);
  effects.push({pts,v,life,maxLife:life,grav});
}
function updateEffects(dt){
  for(let i=effects.length-1;i>=0;i--){
    const e=effects[i]; e.life-=dt;
    if(e.life<=0){ scene.remove(e.pts); e.pts.geometry.dispose(); e.pts.material.dispose(); effects.splice(i,1); continue; }
    const arr=e.pts.geometry.attributes.position.array;
    for(let j=0;j<e.v.length;j++){
      const vel=e.v[j];
      vel.y-=e.grav*dt;
      arr[j*3]+=vel.x*dt; arr[j*3+1]+=vel.y*dt; arr[j*3+2]+=vel.z*dt;
    }
    e.pts.geometry.attributes.position.needsUpdate=true;
    e.pts.material.opacity=clamp(e.life/e.maxLife,0,1);
  }
}
const shockwaves=[];
function spawnShockwave(pos){
  const m=new THREE.Mesh(new THREE.RingGeometry(0.85,1.0,40),
    new THREE.MeshBasicMaterial({color:0xffc98a,transparent:true,opacity:0.85,side:THREE.DoubleSide,depthWrite:false}));
  m.rotation.x=-Math.PI/2; m.position.copy(pos); m.position.y+=0.4;
  scene.add(m); shockwaves.push({m,t:0});
}
function updateShockwaves(dt){
  for(let i=shockwaves.length-1;i>=0;i--){
    const s=shockwaves[i]; s.t+=dt*2.4;
    const sc=1+s.t*16; s.m.scale.set(sc,sc,1);
    s.m.material.opacity=0.85*(1-s.t);
    if(s.t>=1){ scene.remove(s.m); s.m.geometry.dispose(); s.m.material.dispose(); shockwaves.splice(i,1); }
  }
}

/* ============ game state ============ */
const V0=850, GRAV=9.81, KD=2.4e-5, ZERO_RANGE=100;
const ZERO_ANG=Math.atan(0.5*GRAV*Math.pow(ZERO_RANGE/V0,2)/ZERO_RANGE);
const ZOOMS=[{fov:17,label:'4×'},{fov:9.5,label:'8×'},{fov:6.5,label:'12×'}];

let state='menu';            // menu | playing | ended
let mode='timed';
let time=0, timeLeft=90;
let yaw=0, pitch=-0.03, aimYawT=0, aimPitchT=-0.03;
let scoped=false, scopeToggled=false, rmbHold=false, scopeBlend=0, zoomIdx=1, curFov=68;
let breathHeldKey=false, breathHeldTouch=false, stamina=1, breathFactor=1;
let trauma=0, recoil=0;
let ammo=5, reloading=false, reloadT=0, reloadStage=0;
let boltT=0, boltStage=0;
let score=0, hits=0, shots=0, streak=0, maxStreak=0, longestHit=0;
let wind={x:3,z:0.5, tx:3, tz:0.5, next:5};
let rangeInfo={val:0, until:0};
const bullets=[];

const el = {
  score:$('scoreVal'), hits:$('hitVal'), combo:$('comboVal'), timer:$('timerVal'),
  windArrow:$('windArrow'), windVal:$('windVal'), ammo:$('ammo'), ammoText:$('ammoText'),
  lastShot:$('lastShot'), dist:$('distVal'), toast:$('toast'), hitmarker:$('hitmarker'),
  crosshair:$('crosshair'), breathWrap:$('breathWrap'), breathFill:$('breathFill'),
  menu:$('menu'), endPanel:$('endPanel'), bestVal:$('bestVal'), endBest:$('endBest'),
  quitBtn:$('quitBtn'), scopeCv:$('scopeCv'),
};
const sctx = el.scopeCv.getContext('2d');
let scopeW=0, scopeH=0, scopeCleared=true;

function fmtTime(s){ s=Math.max(0,Math.ceil(s)); return s; }
function updateAmmoUI(){
  el.ammo.innerHTML='';
  for(let i=0;i<5;i++){ const b=document.createElement('div'); b.className='bullet'+(i>=ammo?' spent':''); el.ammo.appendChild(b); }
  el.ammoText.innerHTML = reloading ? '<b>···</b> RELOADING' : `<b>${ammo}</b> / 5 &nbsp;•&nbsp; R RELOAD`;
}
let toastTimer=null;
function showToast(txt){
  el.toast.textContent=txt; el.toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.toast.classList.remove('show'),1700);
}
let hmTimer=null;
function showHitmarker(color){
  el.hitmarker.classList.add('show'); el.hitmarker.style.color=color||'#fff';
  clearTimeout(hmTimer); hmTimer=setTimeout(()=>el.hitmarker.classList.remove('show'),140);
}
function bestKey(){ return 'ghostSniperBest_'+mode; }
function refreshBestLabels(){
  const b=store.get(bestKey());
  el.bestVal.textContent = b ? `BEST (${mode==='timed'?'90s':'ENDLESS'}): ${Number(b).toLocaleString()} PTS` : 'NO RECORD YET — SET ONE!';
}

/* ============ shooting & ballistics ============ */
const _v1=new THREE.Vector3(), _v2=new THREE.Vector3(), _v3=new THREE.Vector3();
function segSphere(p0,p1,c,r){
  _v1.subVectors(p1,p0); _v2.subVectors(c,p0);
  const len2=_v1.lengthSq(); if(len2<1e-9) return -1;
  let t=_v2.dot(_v1)/len2; t=clamp(t,0,1);
  _v3.copy(p0).addScaledVector(_v1,t);
  return _v3.distanceTo(c) <= r ? t : -1;
}
function canFire(){ return state==='playing' && !reloading && boltT<=0; }
function shoot(){
  if(state!=='playing') return;
  if(reloading) return;
  if(boltT>0) return;
  if(ammo<=0){ AU.click(); showToast('MAG EMPTY — PRESS R'); startReload(); return; }
  ammo--; shots++; updateAmmoUI();
  camera.updateMatrixWorld();
  const dir=camera.getWorldDirection(new THREE.Vector3());
  const right=new THREE.Vector3(1,0,0).applyQuaternion(camera.quaternion);
  dir.applyAxisAngle(right, ZERO_ANG);
  const muzzle=camera.localToWorld(new THREE.Vector3(0.26,-0.16,-1.05));
  const bullet={ pos:muzzle.clone(), prev:muzzle.clone(), vel:dir.clone().multiplyScalar(V0), life:0, alive:true,
                 tracer:new THREE.Mesh(tracerGeo,tracerMat) };
  bullet.tracer.frustumCulled=false;
  scene.add(bullet.tracer);
  bullets.push(bullet);
  // flash
  flashGroup.position.copy(muzzle).addScaledVector(dir,0.35);
  flashGroup.visible=true; flashT=0.045;
  flashLight.position.copy(flashGroup.position); flashLight.intensity=160;
  spawnBurst(muzzle.clone().addScaledVector(dir,0.9),{count:7,color:0xd8d8d8,size:0.4,speed:1.3,life:0.9,grav:-0.4});
  AU.shot();
  recoil=1; trauma=Math.min(1,trauma+0.20);
  boltT=0.0001; boltStage=0;
}
function startReload(){
  if(reloading || ammo>=5 || state!=='playing') return;
  reloading=true; reloadT=0; reloadStage=0;
}
function pointsFor(t,dist){
  let base=0;
  if(t.type==='plate') base=100+dist;
  else if(t.type==='silhouette') base=120+dist;
  else if(t.type==='balloon') base=160+dist;
  else if(t.type==='barrel') base=200;
  else if(t.type==='runner') base=150+dist;
  else if(t.type==='truck') base=350+dist*0.5;
  return Math.round(base/10)*10;
}
function resolveHit(t,point,fromExplosion=false){
  const dist=Math.round(point.distanceTo(camera.position));
  streak++; maxStreak=Math.max(maxStreak,streak);
  const mult=1+Math.min(streak-1,20)*0.1;
  const gained=Math.round(pointsFor(t,dist)*mult/10)*10;
  score+=gained; hits++; longestHit=Math.max(longestHit,dist);
  el.score.textContent=score.toLocaleString();
  el.hits.textContent=hits;
  el.combo.textContent = streak>=2 ? `🔥 ×${mult.toFixed(1)} COMBO` : '';
  el.lastShot.textContent = `▣ +${gained} ${t.name.toUpperCase()} @ ${dist}m`;
  showToast(`+${gained} • ${t.name} @ ${dist}m`);
  showHitmarker(t.type==='barrel'||t.type==='truck' ? '#ff7a5c' : '#ffffff');

  if(t.type==='plate'){
    t.down=true; t.timer=t.respawn;
    AU.ping(dist,t.baseFreq||2000);
    spawnBurst(point,{count:16,color:0xffd98a,size:0.28,speed:5,life:0.4,grav:7,additive:true});
  } else if(t.type==='silhouette'){
    t.down=true; t.timer=t.respawn;
    AU.thud(dist,0.7);
    spawnBurst(point,{count:12,color:0x8a7a5a,size:0.5,speed:2.5,life:0.6,grav:2});
  } else if(t.type==='balloon'){
    t.down=true; t.timer=t.respawn; t.mesh.visible=false;
    AU.pop(dist);
    spawnBurst(point,{count:22,color:t.color,size:0.34,speed:4,life:0.5,grav:3});
  } else if(t.type==='barrel'){
    explodeBarrel(t,point);
  } else if(t.type==='runner'){
    t.down=true; t.timer=3.2; t.alive=false;
    AU.thud(dist,0.7);
    spawnBurst(point,{count:12,color:0x9a8a68,size:0.5,speed:2.5,life:0.6,grav:2});
  } else if(t.type==='truck'){
    if(!truck.crashed){ truck.crashed=true; truck.smokeT=5; }
    AU.thud(dist,0.8);
    spawnBurst(point,{count:14,color:0xffd98a,size:0.28,speed:5,life:0.4,grav:7,additive:true});
  }
}
function explodeBarrel(t,point){
  if(!t.alive) return;
  t.alive=false; t.down=true; t.timer=t.respawn; t.group.visible=false;
  const dist=point.distanceTo(camera.position);
  AU.explosion(dist);
  spawnBurst(point,{count:60,color:0xff9a3c,size:1.7,speed:9,life:0.55,grav:-3,additive:true});
  spawnBurst(point,{count:26,color:0xff6a26,size:2.6,speed:5,life:0.9,grav:-1.5,additive:true});
  spawnBurst(point,{count:36,color:0x4a4540,size:3.2,speed:3.5,life:1.9,grav:-0.6});
  spawnShockwave(point);
  flashLight.position.copy(point); flashLight.intensity=420; flashT=Math.max(flashT,0.09);
  trauma=Math.min(1,trauma+clamp(14/dist,0.05,0.65));
  // chain damage
  targets.forEach(o=>{
    if(o===t || !o.alive) return;
    const c=o.colliders[0] ? o.colliders[0].c : o.group.position;
    if(c.distanceTo(point) < 7.5) resolveHit(o, c.clone(), true);
  });
}
function endBulletMiss(b,point){
  streak=0; el.combo.textContent='';
  const dist=point?Math.round(point.distanceTo(camera.position)):0;
  el.lastShot.textContent = point ? `MISS @ ~${dist}m — mind wind & holdover` : 'MISS — shot sailed past the range';
  el.lastShot.style.color='#ffb59d';
  setTimeout(()=>{ el.lastShot.style.color=''; },1600);
}
function updateBullets(dt){
  const STEP=0.0016;
  for(let i=bullets.length-1;i>=0;i--){
    const b=bullets[i]; b.life+=dt; b.acc=(b.acc||0)+dt;
    let done=false;
    while(b.acc>=STEP && b.alive){
      b.acc-=STEP;
      b.prev.copy(b.pos);
      _v1.copy(b.vel); _v1.x-=wind.x; _v1.z-=wind.z;      // relative wind (current wind vec)
      const sp=_v1.length();
      b.vel.x += (-KD*sp*_v1.x)*STEP;
      b.vel.z += (-KD*sp*_v1.z)*STEP;
      b.vel.y += (-KD*sp*_v1.y - GRAV)*STEP;
      b.pos.addScaledVector(b.vel,STEP);
      // earliest hit along segment
      let bestT=2, bestTarget=null, bestPoint=null, groundT=2, groundPoint=null;
      for(const t of targets){
        if(!t.alive || t.down) continue;
        for(const col of t.colliders){
          const tt=segSphere(b.prev,b.pos,col.c,col.r);
          if(tt>=0 && tt<bestT){ bestT=tt; bestTarget=t; bestPoint=b.prev.clone().lerp(b.pos,tt); }
        }
      }
      const gyPrev=groundH(b.prev.x,b.prev.z), gyNow=groundH(b.pos.x,b.pos.z);
      if(b.prev.y>=gyPrev && b.pos.y<gyNow){
        const ty=(b.prev.y-gyPrev)/Math.max(0.0001,(b.prev.y-b.pos.y)-(gyNow-gyPrev)*-1 + (gyNow-gyPrev) + (b.prev.y-b.pos.y)*0 + ((b.prev.y-gyPrev)-(b.pos.y-gyNow))*0 + (b.prev.y-gyPrev) - (b.pos.y-gyNow) + (b.prev.y-b.pos.y));
        groundT=clamp((b.prev.y-gyPrev)/Math.max(0.0001,(b.prev.y-gyPrev)+(gyNow-b.pos.y)),0,1);
        groundPoint=b.prev.clone().lerp(b.pos,groundT);
      }
      if(bestTarget && bestT<=groundT){
        scene.remove(b.tracer); b.alive=false; done=true;
        resolveHit(bestTarget,bestPoint);
        break;
      }
      if(groundPoint){
        scene.remove(b.tracer); b.alive=false; done=true;
        spawnBurst(groundPoint,{count:16,color:0xc9b18a,size:0.8,speed:3.2,life:0.7,grav:2.2});
        AU.thud(groundPoint.distanceTo(camera.position),0.45);
        endBulletMiss(b,groundPoint);
        break;
      }
      if(b.pos.y<-10 || b.life>3.4){ b.alive=false; done=true; }
    }
    if(!b.alive){ scene.remove(b.tracer); bullets.splice(i,1); continue; }
    // tracer visual
    b.tracer.position.copy(b.pos);
    _v2.copy(b.vel).normalize();
    b.tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),_v2);
    if(b.life>3.4){ scene.remove(b.tracer); bullets.splice(i,1); endBulletMiss(b,null); }
  }
}

/* ============ targets animation ============ */
function resetTarget(t){
  t.alive=true; t.down=false; t.timer=0; t.fall=0;
  t.group.rotation.x=0; t.group.visible=true;
  if(t.type==='balloon') t.mesh.visible=true;
}
function updateTargets(dt){
  for(const t of targets){
    if(t.type==='truck'||t.type==='runner') continue;
    if(t.type==='balloon'){
      if(t.down){ t.timer-=dt; if(t.timer<=0){ t.down=false; t.mesh.visible=true; } }
      else t.mesh.visible=true;
      t.alive=!t.down;
      continue;
    }
    if(t.type==='barrel'){
      if(t.down){ t.timer-=dt; if(t.timer<=0){ t.down=false; t.alive=true; t.group.visible=true; } }
      continue;
    }
    t.fall=t.fall||0;
    if(t.down){ t.fall=Math.min(1,t.fall+dt/0.38); t.timer-=dt; if(t.timer<=0) t.down=false; }
    else t.fall=Math.max(0,t.fall-dt/0.55);
    t.group.rotation.x=-1.45*easeOutBack(t.fall);
    t.alive=t.fall<0.35;
  }
}

/* ============ wind ============ */
function updateWind(dt){
  wind.next-=dt;
  if(wind.next<=0){
    wind.next=rand(6,12);
    const ang=rand(0,Math.PI*2);
    const sp=rand(0.5,8.5)*(Math.random()<0.25?0.3:1);
    wind.tx=Math.sin(ang)*sp; wind.tz=Math.cos(ang)*sp;
  }
  const gust=clamp(0.78+0.4*Math.sin(time*0.7)+0.22*Math.sin(time*2.3+1.7),0.25,1.45);
  wind.x=lerp(wind.x, wind.tx*gust, 1-Math.exp(-dt*0.8));
  wind.z=lerp(wind.z, wind.tz*gust, 1-Math.exp(-dt*0.8));
  AU.setWind(Math.hypot(wind.x,wind.z));
  flags.forEach(f=>{
    const sp=Math.hypot(wind.x,wind.z);
    f.fg.rotation.y=Math.atan2(wind.x,wind.z)-Math.PI/2;
    f.cloth.scale.x=0.35+0.65*clamp(sp/7,0,1);
    f.cloth.rotation.z = sp<0.8 ? -0.85*(1-sp) : Math.sin(time*7+f.phase)*0.08*clamp(sp/5,0,1);
  });
}
let windHudT=0;
function updateWindHUD(dt){
  windHudT-=dt; if(windHudT>0) return; windHudT=0.12;
  const sp=Math.hypot(wind.x,wind.z);
  const fwd=_v1.set(-Math.sin(yaw),0,-Math.cos(yaw));
  const right=_v2.set(Math.cos(yaw),0,-Math.sin(yaw));
  const rel=Math.atan2(wind.x*right.x+wind.z*right.z, wind.x*fwd.x+wind.z*fwd.z)*180/Math.PI;
  el.windArrow.style.transform=`rotate(${rel}deg)`;
  el.windVal.textContent=`${sp.toFixed(1)} m/s`;
}

/* ============ rangefinder ============ */
function rangefind(){
  if(state!=='playing') return;
  camera.updateMatrixWorld();
  const dir=camera.getWorldDirection(new THREE.Vector3());
  const origin=camera.position.clone();
  let found=0;
  const p=new THREE.Vector3();
  for(let d=2; d<1250; d+=1.5){
    p.copy(origin).addScaledVector(dir,d);
    let hit=false;
    for(const t of targets){
      if(!t.alive||t.down) continue;
      for(const col of t.colliders){ if(p.distanceTo(col.c) < col.r+0.2){ hit=true; break; } }
      if(hit) break;
    }
    if(hit || p.y<=groundH(p.x,p.z)){ found=Math.round(d); break; }
  }
  rangeInfo.val=found; rangeInfo.until=time+4;
  el.dist.textContent = found ? `▣ RANGE ${found} m` : 'RANGEFINDER [X]';
  AU.beep();
}

/* ============ scope overlay ============ */
function resizeScope(){
  const dpr=Math.min(devicePixelRatio||1,2);
  scopeW=innerWidth; scopeH=innerHeight;
  el.scopeCv.width=innerWidth*dpr; el.scopeCv.height=innerHeight*dpr;
  sctx.setTransform(dpr,0,0,dpr,0,0);
  scopeCleared=true;
}
function drawScope(){
  if(scopeBlend<0.02){
    if(!scopeCleared){ sctx.clearRect(0,0,scopeW,scopeH); scopeCleared=true; }
    return;
  }
  scopeCleared=false;
  const w=scopeW,h=scopeH,cx=w/2,cy=h/2;
  const R=Math.min(w,h)*0.475;
  sctx.clearRect(0,0,w,h);
  sctx.save();
  sctx.globalAlpha=scopeBlend;
  // black outside
  sctx.fillStyle='#000';
  sctx.beginPath();
  sctx.rect(0,0,w,h); sctx.arc(cx,cy,R,0,Math.PI*2,true);
  sctx.fill('evenodd');
  sctx.beginPath(); sctx.arc(cx,cy,R,0,Math.PI*2); sctx.clip();
  // glass tint + edge shadow
  let gr=sctx.createRadialGradient(cx,cy,R*0.1,cx,cy,R);
  gr.addColorStop(0,'rgba(140,180,220,0.05)'); gr.addColorStop(0.82,'rgba(20,26,38,0.10)'); gr.addColorStop(1,'rgba(0,0,0,0.5)');
  sctx.fillStyle=gr; sctx.fillRect(cx-R,cy-R,R*2,R*2);
  // reticle
  const fovRad=curFov*Math.PI/180;
  const milPx=0.001/fovRad*(2*R);
  const lw=Math.max(1.2,h*0.0016);
  const drawLine=(x1,y1,x2,y2,width,style)=>{
    sctx.strokeStyle=style; sctx.lineWidth=width; sctx.beginPath(); sctx.moveTo(x1,y1); sctx.lineTo(x2,y2); sctx.stroke();
  };
  const ink='rgba(12,12,12,0.92)';
  // thick posts (outer)
  const post=R*0.74;
  drawLine(cx-R,cy,cx-post,cy,lw*3.2,ink); drawLine(cx+post,cy,cx+R,cy,lw*3.2,ink);
  drawLine(cx,cy-R,cx,cy-post,lw*3.2,ink); drawLine(cx,cy+post,cx,cy+R,lw*3.2,ink);
  // thin cross
  drawLine(cx-R*0.72,cy,cx+R*0.72,cy,lw,ink); drawLine(cx,cy-R*0.72,cx,cy+R*0.72,lw,ink);
  // mil dots
  sctx.fillStyle=ink;
  const dotR=Math.max(1.3,R*0.0042);
  for(let m=-14;m<=14;m++){
    if(m===0) continue;
    const o=m*milPx;
    if(Math.abs(o)<R*0.7){
      sctx.beginPath(); sctx.arc(cx+o,cy,dotR,0,Math.PI*2); sctx.fill();
      sctx.beginPath(); sctx.arc(cx,cy+o,dotR,0,Math.PI*2); sctx.fill();
    }
  }
  sctx.beginPath(); sctx.arc(cx,cy,Math.max(1.4,lw*0.9),0,Math.PI*2); sctx.fill();
  // mil numbers
  const fs=clamp(R*0.044,10,22);
  sctx.font=`700 ${fs}px Arial`; sctx.fillStyle='rgba(12,12,12,0.9)';
  sctx.textAlign='center'; sctx.textBaseline='top';
  const labelMils = milPx>22 ? [2,4,6,8,10] : milPx>10 ? [4,8,12] : [10,20];
  labelMils.forEach(m=>{
    if(m*milPx<R*0.68){
      if(m*milPx>fs*2.3){
        sctx.fillText(String(m), cx-m*milPx, cy+fs*0.8);
        sctx.fillText(String(m), cx+m*milPx, cy+fs*0.8);
      }
      if(m*milPx>fs*1.7){
        sctx.textAlign='left'; sctx.fillText(String(m), cx+fs*1.15, cy+m*milPx-fs*0.5);
        sctx.textAlign='center';
      }
    }
  });
  // zoom label
  sctx.font=`800 ${fs*0.95}px Arial`; sctx.textAlign='center'; sctx.textBaseline='bottom';
  sctx.fillStyle='rgba(255,184,77,0.95)';
  sctx.fillText(ZOOMS[zoomIdx].label, cx, cy-R+fs*2.1);
  // rangefinder readout
  if(rangeInfo.val>0 && time<rangeInfo.until){
    sctx.font=`800 ${fs*1.15}px Arial`;
    sctx.fillStyle='#ffb84d';
    sctx.shadowColor='rgba(0,0,0,0.8)'; sctx.shadowBlur=6;
    sctx.fillText(`${rangeInfo.val} m`, cx, cy+R-fs*1.1);
    sctx.shadowBlur=0;
  }
  sctx.restore();
}

/* ============ input ============ */
let mouseNX=0, mouseNY=0, inputMode='mouse';
/* mouse calibration: recenters aim mapping on scope/zoom transitions so view never jumps */
let calYaw=0, calPitch=-0.03, calNX=0, calNY=0, prevScoped=false, prevZoomIdx=1;
function calibrateAim(){ calYaw=yaw; calPitch=pitch; calNX=mouseNX; calNY=mouseNY; }
const cvs=renderer.domElement;
cvs.addEventListener('contextmenu', e=>e.preventDefault());
/* pointer-lock aiming (FPS style) with absolute-mouse fallback */
let lockActive=false;
function tryLock(){ try{ const p=cvs.requestPointerLock(); if(p && p.catch) p.catch(()=>{}); }catch(err){} }
function exitLock(){ if(lockActive && document.pointerLockElement===cvs){ try{ document.exitPointerLock(); }catch(err){} } }
document.addEventListener('pointerlockchange', ()=>{
  const was=lockActive;
  lockActive = document.pointerLockElement===cvs;
  if(was && !lockActive){ inputMode='mouse'; calibrateAim(); }
});
window.addEventListener('pointermove', e=>{
  if(state!=='playing') return;
  if(lockActive){
    inputMode='lock';
    const fovRad=curFov*Math.PI/180;
    const sensY=(fovRad*1.05/Math.max(1,innerWidth))*1.7;
    const sensP=(fovRad*0.85/Math.max(1,innerHeight))*1.7;
    aimYawT=clamp(aimYawT-(e.movementX||0)*sensY,-1.15,1.15);
    aimPitchT=clamp(aimPitchT-(e.movementY||0)*sensP,-0.62,0.42);
  } else if(e.pointerType==='mouse'){
    inputMode='mouse';
    mouseNX=(e.clientX/innerWidth)*2-1;
    mouseNY=(e.clientY/innerHeight)*2-1;
  }
});
let touchDrag=null;
cvs.addEventListener('pointerdown', e=>{
  if(state!=='playing') return;
  if(e.pointerType==='touch'){
    inputMode='touch'; touchDrag={id:e.pointerId,x:e.clientX,y:e.clientY};
    cvs.setPointerCapture(e.pointerId);
  } else {
    if(!lockActive) tryLock();
    if(e.button===2){ rmbHold=true; }
    else if(e.button===0){ shoot(); }
  }
});
cvs.addEventListener('pointermove', e=>{
  if(inputMode!=='touch' || !touchDrag || e.pointerId!==touchDrag.id) return;
  const dx=e.clientX-touchDrag.x, dy=e.clientY-touchDrag.y;
  touchDrag.x=e.clientX; touchDrag.y=e.clientY;
  const fovRad=curFov*Math.PI/180;
  const sens=fovRad/Math.max(1,innerHeight)*2.1;
  aimYawT=clamp(aimYawT-dx*sens,-1.15,1.15);
  aimPitchT=clamp(aimPitchT-dy*sens,-0.55,0.35);
});
function endPointer(e){
  if(e.pointerType!=='touch' && e.button===2) rmbHold=false;
  if(touchDrag && e.pointerId===touchDrag.id) touchDrag=null;
}
cvs.addEventListener('pointerup', endPointer);
cvs.addEventListener('pointercancel', endPointer);
window.addEventListener('pointerup', e=>{ if(e.button===2) rmbHold=false; });
cvs.addEventListener('wheel', e=>{
  if(state!=='playing' || !scoped) return;
  zoomIdx=clamp(zoomIdx+(e.deltaY>0?1:-1),0,2);
},{passive:true});
window.addEventListener('keydown', e=>{
  if(e.code==='ShiftLeft'||e.code==='ShiftRight') breathHeldKey=true;
  if(state!=='playing') return;
  if(e.code==='Space'){ e.preventDefault(); if(!e.repeat) shoot(); }
  else if(e.code==='KeyR') startReload();
  else if(e.code==='KeyX') rangefind();
  else if(e.code==='KeyC') scopeToggled=!scopeToggled;
  else if(e.code==='Digit1') zoomIdx=0;
  else if(e.code==='Digit2') zoomIdx=1;
  else if(e.code==='Digit3') zoomIdx=2;
});
window.addEventListener('keyup', e=>{
  if(e.code==='ShiftLeft'||e.code==='ShiftRight') breathHeldKey=false;
});
/* touch buttons */
function bindHold(id,down,up){
  const b=$(id); if(!b) return;
  let lastPD=0;
  b.addEventListener('pointerdown', e=>{ e.preventDefault(); e.stopPropagation(); lastPD=performance.now(); down(); });
  b.addEventListener('click', e=>{ e.preventDefault(); if(performance.now()-lastPD>450) down(); });
  ['pointerup','pointerleave','pointercancel'].forEach(ev=>b.addEventListener(ev, e=>{ e.preventDefault(); if(up) up(); }));
}
bindHold('btnFire', ()=>shoot());
bindHold('btnScope', ()=>{ scopeToggled=!scopeToggled; });
bindHold('btnBreath', ()=>{ breathHeldTouch=true; }, ()=>{ breathHeldTouch=false; });
bindHold('btnZoom', ()=>{ zoomIdx=(zoomIdx+1)%3; });
bindHold('btnReload', ()=>startReload());
bindHold('btnRange', ()=>rangefind());

/* ============ round flow ============ */
function resetRound(){
  score=0; hits=0; shots=0; streak=0; maxStreak=0; longestHit=0;
  ammo=5; reloading=false; boltT=0; recoil=0; trauma=0;
  scoped=false; scopeToggled=false; rmbHold=false; zoomIdx=1;
  yaw=0; pitch=-0.03; aimYawT=0; aimPitchT=-0.03;
  calYaw=0; calPitch=-0.03; calNX=mouseNX; calNY=mouseNY; prevScoped=false; prevZoomIdx=zoomIdx;
  rangeInfo={val:0,until:0};
  bullets.forEach(b=>scene.remove(b.tracer)); bullets.length=0;
  runners.forEach(r=>{ scene.remove(r.group); const ix=targets.indexOf(r); if(ix>=0) targets.splice(ix,1); });
  runners.length=0; runnerSpawnT=2.5;
  targets.forEach(resetTarget);
  truck.crashed=false; truck.x=-28; truck.dir=1; truck.smokeT=0; truck.group.rotation.z=0;
  wind={x:rand(-4,4),z:rand(-2,2),tx:0,tz:0,next:3};
  el.score.textContent='0'; el.hits.textContent='0'; el.combo.textContent='';
  el.lastShot.textContent='—'; el.dist.textContent='RANGEFINDER [X]';
  updateAmmoUI();
}
function startRound(){
  AU.init();
  resetRound();
  state='playing';
  timeLeft = mode==='timed' ? 90 : Infinity;
  el.menu.classList.add('hidden'); el.endPanel.classList.add('hidden');
  el.quitBtn.style.display='block';
  cvs.style.cursor='none';
  tryLock();
  showToast(mode==='timed' ? '⏱ 90 SECONDS — MAX SCORE!' : '♾ ENDLESS RANGE — GOOD HUNTING');
}
function endRound(){
  state='ended'; scoped=false; scopeToggled=false; rmbHold=false; exitLock();
  cvs.style.cursor='default';
  const acc = shots>0 ? Math.round(hits/shots*100) : 0;
  $('endScore').textContent=score.toLocaleString();
  $('endAcc').textContent=acc+'%';
  $('endLong').textContent=longestHit+'m';
  $('endCombo').textContent='×'+(1+Math.min(maxStreak-1,20)*0.1).toFixed(1);
  const prev=Number(store.get(bestKey())||0);
  let newBest=false;
  if(score>prev){ store.set(bestKey(),String(score)); newBest=true; }
  el.endBest.textContent = newBest ? '★ NEW PERSONAL BEST! ★' : `BEST: ${Math.max(prev,score).toLocaleString()} PTS`;
  refreshBestLabels();
  el.quitBtn.style.display='none';
  el.endPanel.classList.remove('hidden');
}
function toMenu(){
  state='menu'; scoped=false; scopeToggled=false; rmbHold=false; exitLock();
  cvs.style.cursor='default';
  el.endPanel.classList.add('hidden');
  el.quitBtn.style.display='none';
  el.menu.classList.remove('hidden');
  refreshBestLabels();
}
$('modeTimed').addEventListener('click', ()=>{ mode='timed'; $('modeTimed').classList.add('sel'); $('modeEndless').classList.remove('sel'); refreshBestLabels(); });
$('modeEndless').addEventListener('click', ()=>{ mode='endless'; $('modeEndless').classList.add('sel'); $('modeTimed').classList.remove('sel'); refreshBestLabels(); });
$('startBtn').addEventListener('click', ()=>{ if(state==='menu') startRound(); });
$('startBtn').addEventListener('pointerdown', ()=>{ if(state==='menu') startRound(); });
$('againBtn').addEventListener('click', ()=>{ if(state==='ended') startRound(); });
$('againBtn').addEventListener('pointerdown', ()=>{ if(state==='ended') startRound(); });
$('menuBtn2').addEventListener('click', toMenu);
el.quitBtn.addEventListener('click', toMenu);
refreshBestLabels();
updateAmmoUI();

/* mobile HUD offsets so buttons don't cover panels */
if(matchMedia('(hover: none) and (pointer: coarse)').matches){
  $('ammoBox').style.bottom='198px';
  $('lastShotBox').style.bottom='148px';
}

/* resize */
window.addEventListener('resize', ()=>{
  camera.aspect=innerWidth/innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);
  resizeScope();
});
resizeScope();

/* ============ main loop ============ */
const clock=new THREE.Clock();
let frameErrShown=false;
function animate(){
  requestAnimationFrame(animate);
  try{ animateFrame(); }catch(err){ if(!frameErrShown){ frameErrShown=true; try{ showToast('⚠ ERROR: '+err.message); }catch(e2){} console.error(err); } }
}
function animateFrame(){
  const dt=Math.min(clock.getDelta(),0.05);
  time+=dt;

  /* --- aim --- */
  scoped = (rmbHold || scopeToggled) && state==='playing';
  const targetFov = scoped ? ZOOMS[zoomIdx].fov : 68;
  curFov=lerp(curFov,targetFov,1-Math.exp(-dt*11));
  if(Math.abs(camera.fov-curFov)>0.01){ camera.fov=curFov; camera.updateProjectionMatrix(); }
  scopeBlend=lerp(scopeBlend, scoped?1:0, 1-Math.exp(-dt*16));
  el.crosshair.style.opacity = (state==='playing' && scopeBlend<0.5) ? 0.85 : 0;

  if(state==='menu'){
    camera.position.copy(PLAYER);
    camera.rotation.y=Math.sin(time*0.06)*0.35;
    camera.rotation.x=-0.045+Math.sin(time*0.043)*0.02;
    rifle.visible=true;
  } else {
    if(state==='playing' || state==='ended'){
      if(scoped!==prevScoped){ calibrateAim(); prevScoped=scoped; }
      if(zoomIdx!==prevZoomIdx){ prevZoomIdx=zoomIdx; if(scoped) calibrateAim(); }
      if(inputMode==='mouse' && state==='playing'){
        const fovRad=curFov*Math.PI/180;
        const rangeYaw = scoped? fovRad*1.05 : 0.95;
        const rangePitch = scoped? fovRad*0.85 : 0.6;
        aimYawT = clamp(calYaw - (mouseNX-calNX)*rangeYaw, -1.15, 1.15);
        aimPitchT = clamp(calPitch - (mouseNY-calNY)*rangePitch, -0.62, 0.42);
      }
      const k=1-Math.exp(-dt*(scoped?26:16));
      yaw=lerp(yaw,aimYawT,k);
      pitch=lerp(pitch,aimPitchT,k);
      // breath
      const holding=(breathHeldKey||breathHeldTouch) && state==='playing';
      if(holding && stamina>0){ stamina=Math.max(0,stamina-dt/4.5); }
      else { stamina=Math.min(1,stamina+dt/6); }
      const breathTarget=holding&&stamina>0 ? 0.12 : 1;
      breathFactor=lerp(breathFactor,breathTarget,1-Math.exp(-dt*9));
      // sway (figure-eight breathing + micro jitter)
      const swayAmp=0.0028*(scoped?1:1.25)*breathFactor;
      const swayP=(Math.sin(time*2*Math.PI*0.22)+0.6*Math.sin(time*2*Math.PI*0.53+1.3))/1.6*swayAmp;
      const swayY=(Math.sin(time*2*Math.PI*0.19+2.1)+0.6*Math.sin(time*2*Math.PI*0.47+0.5))/1.6*swayAmp*0.8;
      const jit=(stamina<0.15&&holding)?0.0012:0;
      // camera shake
      trauma=Math.max(0,trauma-dt*1.6);
      const sh=trauma*trauma;
      const shY=sh*0.03*Math.sin(time*91.0), shP=sh*0.03*Math.sin(time*83.0+2.0);
      recoil*=Math.exp(-dt*9);
      camera.position.copy(PLAYER);
      camera.rotation.y=yaw+swayY+shY;
      camera.rotation.x=pitch+swayP+shP+recoil*0.0075;
      // rifle animation
      rifle.visible = scopeBlend<0.45;
      rifle.position.z=RIFLE_BASE.z+recoil*0.055;
      rifle.rotation.x=recoil*0.05;
      // breath HUD
      const showBreath = scoped;
      el.breathWrap.classList.toggle('show', showBreath);
      if(showBreath) el.breathFill.style.width=(stamina*100).toFixed(0)+'%';
    }
  }

  /* bolt cycle */
  if(boltT>0){
    boltT+=dt/0.85;
    const p=boltT;
    if(p>0.28 && boltStage===0){ boltStage=1; AU.bolt(true); }
    if(p>0.88 && boltStage===1){ boltStage=2; AU.bolt(false); }
    const lift=(p<0.5)? sstep(0.05,0.3,p) : 1-sstep(0.7,0.95,p);
    const pull=sstep(0.3,0.55,p)*(1-sstep(0.6,0.85,p));
    boltGroup.rotation.x=-0.75*lift;
    boltGroup.position.z=0.09+0.085*pull;
    if(p>=1){ boltT=0; boltGroup.rotation.x=0; boltGroup.position.z=0.09; }
  }
  /* reload */
  if(reloading){
    reloadT+=dt;
    if(reloadT>0.3 && reloadStage===0){ reloadStage=1; AU.click(); }
    if(reloadT>1.0 && reloadStage===1){ reloadStage=2; AU.click(); }
    rifle.rotation.x += 0.18*Math.sin(Math.PI*clamp(reloadT/1.7,0,1));
    if(reloadT>=1.7){ reloading=false; ammo=5; updateAmmoUI(); boltT=0.0001; boltStage=99; }
  }

  /* flash decay */
  if(flashT>0){ flashT-=dt; if(flashT<=0){ flashGroup.visible=false; flashLight.intensity=0; } }

  /* timer */
  if(state==='playing'){
    if(mode==='timed'){
      timeLeft-=dt;
      el.timer.textContent=fmtTime(timeLeft);
      el.timer.classList.toggle('low', timeLeft<=10);
      if(timeLeft<=0){ el.timer.textContent='0'; endRound(); }
    } else {
      el.timer.textContent='∞';
      el.timer.classList.remove('low');
    }
  }

  updateWind(dt);
  if(state==='playing') updateWindHUD(dt);
  updateTruck(dt,time);
  updateRunners(dt);
  updateHeli(dt);
  clouds.forEach(c=>{ c.position.x+=dt*3; if(c.position.x>1150) c.position.x=-1150; });
  updateTargets(dt);
  updateEffects(dt);
  for(const mx of animMixers) mx.update(dt);
  updateShockwaves(dt);
  if(state==='playing' || state==='ended') updateBullets(dt);

  drawScope();
  renderer.render(scene,camera);
}
animate();
