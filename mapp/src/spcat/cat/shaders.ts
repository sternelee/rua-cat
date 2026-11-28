/*
 * The cat's GLSL, verbatim from the original build.
 * Vertex: fur shells, tail wag, potato/paw weights, head/body motion, comb
 * field, dent under the hand. Fragment: face patches, tears, blush, toe
 * beans, per-strand shell fur.
 */

// Head pivot and body pivot in model space.
const HEAD_PIVOT = [-0.03, 0, 0.3];
const BODY_PIVOT = [-0.02, 0, -0.1];

export const VERT = `
attribute vec4 aP;attribute vec4 aN;attribute vec2 aU;
uniform vec4 uCam;uniform vec4 uProj;uniform vec4 uBody;uniform vec4 uHead;uniform vec4 uMisc;uniform vec4 uPtr;uniform vec4 uAct;uniform vec4 uSteal;
uniform sampler2D uComb;
varying vec2 vU;varying vec3 vRest;varying vec3 vN;varying float vDent;varying float vComb;varying float vW;varying float vCap;varying float vHide;varying float vFade;
vec2 rot(vec2 v,float a){float c=cos(a),s=sin(a);return vec2(v.x*c-v.y*s,v.x*s+v.y*c);}
void main(){
  vec3 p=aP.xyz;vec3 n=normalize(aN.xyz);
  vRest=p;vU=aU;
  float h=uCam.w;                       // which fur shell this is: 0 skin .. 1 tips
  // where the hand has combed: direction + freshness, read from the comb field
  vec4 cb=texture2D(uComb,(p.xz+vec2(.8,1.))/vec2(1.6,2.));
  vec2 cd=cb.rg*2.-1.;float ca=cb.a*(1.-smoothstep(-.25,.1,n.y));
  // short fur around the eyes, nose and mouth so the face stays readable
  float face=smoothstep(.07,.19,length(p.xz-vec2(-.182,.645)))*smoothstep(.07,.19,length(p.xz-vec2(.137,.565)))*smoothstep(.03,.13,length(p.xz-vec2(-.06,.45)));
  face=mix(1.,.3+.7*face,(1.-smoothstep(-.3,-.1,p.y)));
  // tail: everything sticking out behind on the right, bending more towards the tip
  float wt=smoothstep(.42,.56,p.x)*(1.-smoothstep(-.34,-.22,p.z))*smoothstep(-.05,.15,p.y);
  vec2 td=p.xz-vec2(.42,-.62);float ta=uMisc.x*wt*(.5+1.6*length(td));
  p.xz=vec2(.42,-.62)+rot(td,ta);n.xz=rot(n.xz,ta);
  // potato + paws
  // weights from Blender: 1 = potato, 0.8 = the paws holding it, fading out along the arms
  // (the added tummy patch reuses the weight channel for its feathered edge: 0 at the rim .. 0.4 inside)
  float tum=step(aN.w,-.75)*step(aP.w,.5);
  float wgt=aP.w*(1.-tum);vFade=mix(1.,aP.w/.4,tum);
  float wp=min(wgt/.8,1.);float pot=step(.9,wgt);vW=wgt;
  p.z+=uMisc.y*wp;
  // "here, have some": the potato is held out towards the viewer as one rigid piece,
  // tipped forward to show the flesh; only the arms stretch
  vec3 pc=p-vec3(-.052,-.542,.067);
  vec3 po=pc*(1.+.28*uAct.x);
  po.yz=rot(po.yz,.55*uAct.x);po.xz=rot(po.xz,.2*uAct.x);
  po+=vec3(-.03,-.42,.0)*uAct.x;
  p=mix(p,po+vec3(-.052,-.542,.067),wp);
  // the empty paws open up and stretch out, pads towards you
  float pw=smoothstep(.5,.8,wgt)*(1.-pot)*uSteal.x;
  vec3 pcn=aP.x<-.05?vec3(-.333,-.602,-.011):vec3(.182,-.594,-.021);
  p=mix(p,pcn+(p-pcn)*1.2+vec3(0.,-.05,.04),pw);
  p.xz+=uSteal.yz*wp*(1.-pot);
  // head: tilt, turn, nod
  float wh=smoothstep(.2,.4,p.z)*(1.-wp*.8);
  vec3 hp=p-vec3(${HEAD_PIVOT.join(",")});
  hp.xz=rot(hp.xz,uHead.x*wh);n.xz=rot(n.xz,uHead.x*wh);
  hp.xy=rot(hp.xy,uHead.y*wh);n.xy=rot(n.xy,uHead.y*wh);
  p=hp+vec3(${HEAD_PIVOT.join(",")});p.z+=uHead.z*wh;
  // squash & stretch from the ground, lean. The potato is a solid thing: it rides along with the
  // body's motion at its centre but keeps its own shape.
  vec3 pcen=vec3(-.052,-.542,.067+uMisc.y)+vec3(-.03,-.42,0.)*uAct.x;
  vec3 ref=mix(p,pcen,pot);
  float up=max(0.,(ref.z-(-0.952))/1.9);
  p=vec3(-.05+(ref.x+.05)*uBody.x+uBody.z*pow(up,1.35)*.1,ref.y*uBody.x,-0.952+(ref.z-(-0.952))*uBody.y)+(p-ref);
  // the loose skin slides with the strokes (and stays a while), and dents under the hand — fur only,
  // never the potato
  float softv=1.-pot;
  ca*=softv;
  p.xz+=cd*ca*.03;
  vec2 dd=p.xz-uPtr.xy;float w=exp(-dot(dd,dd)/.035)*uMisc.z*(1.-smoothstep(-.15,.25,n.y))*softv;
  p.y+=w*.07;p.xz+=uPtr.zw*w-dd*w*.2;vDent=w;vComb=ca;
  // fur: strands grow along the normal, droop a little, lie down along the stroke, flatten under the hand
  float len=uMisc.w*face*(1.-.4*ca-.5*w);
  vec3 flow=mix(vec3(0.,0.,-1.),normalize(vRest-vec3(-.05,-.75,.47)),smoothstep(.25,.45,vRest.z));
  flow+=vec3(cd.x,0.,cd.y)*ca*1.6;
  flow-=n*dot(flow,n);
  p+=n*len*h*(.55+.45*h)+flow*len*(.75*h+.55*h*h);
  // the whole cat turns a little towards the hand
  vec3 q=p-vec3(${BODY_PIVOT.join(",")});
  q.xy=rot(q.xy,uBody.w);n.xy=rot(n.xy,uBody.w);
  q.yz=rot(q.yz,uHead.w);n.yz=rot(n.yz,uHead.w);
  p=q+vec3(${BODY_PIVOT.join(",")});
  // tummy patch: tucked just behind the real fur normally; once the potato is gone its feathered
  // band rides on top of the real coat (a fur length up), so the two coats never interleave
  p.y+=tum*(1.-smoothstep(.8,1.,vFade))*(.008-(.008+.016*smoothstep(.4,.7,vFade))*uSteal.x);
  float wsk=max(aN.w,0.);p.xz+=uAct.yz*wsk*wsk;vCap=step(aN.w,-.75);vHide=step(aN.w,-.25)*(1.-vCap);
  vN=n;
  vec3 v=vec3(p.x-uCam.x,p.z-uCam.y,-(p.y+uCam.z));
  gl_Position=vec4(v.x*uProj.x,v.y*uProj.y,(v.z*(uProj.w+uProj.z)+2.*uProj.w*uProj.z)/(uProj.z-uProj.w),-v.z);
}`;

export const FRAG = `
precision mediump float;
varying vec2 vU;varying vec3 vRest;varying vec3 vN;varying float vDent;varying float vComb;varying float vW;varying float vCap;varying float vHide;varying float vFade;
uniform sampler2D uTex;uniform sampler2D uFur;uniform sampler2D uFaces;
uniform vec4 uFace;uniform vec4 uFx;uniform vec4 uCry;
uniform float uPass; // 0=全部 1=身体(不含红薯) 2=仅红薯
vec2 rot(vec2 v,float a){float c=cos(a),s=sin(a);return vec2(v.x*c-v.y*s,v.x*s+v.y*c);}
// expression patches painted in Blender over the model's own face: row 0 eyes, row 1 mouths
vec4 patch(float cell,float row){
  vec2 f=(vRest.xz-vec2(-.40,.30))/vec2(.76,.50);
  if(f.x<.003||f.x>.997||f.y<.003||f.y>.997)return vec4(0.);
  return texture2D(uFaces,vec2((cell+f.x)/4.,(row+1.-f.y)/2.));
}
// a tear running down from the outer corner of an eye; longer the sadder the cat is
float tear(vec2 E,float sx){
  vec2 q=rot(vRest.xz-E,.245);
  float cry=uCry.x;float len=.04+.24*cry;float top=-.118;
  float x0=sx*.058+.005*sin(q.y*60.+uCry.y*3.);
  float st=(1.-smoothstep(.005,.011,abs(q.x-x0)))*step(q.y,top)*step(top-len,q.y)*smoothstep(.2,.55,cry);
  float dy=top-fract(uCry.y*.85+sx*.27)*len;
  float drop=(1.-smoothstep(.75,1.,length((q-vec2(x0,dy))/vec2(.015,.021))))*smoothstep(.08,.3,cry);
  return max(st*.8,drop);
}
// toe beans: one big pad and four toes, around a paw centre
float beans(vec2 P){
  vec2 q=vRest.xz-P;
  float m=1.-smoothstep(.8,1.,length((q-vec2(0.,-.026))/vec2(.046,.036)));
  m=max(m,1.-smoothstep(.75,1.,length((q-vec2(-.056,.020))/vec2(.019,.024))));
  m=max(m,1.-smoothstep(.75,1.,length((q-vec2(-.022,.050))/vec2(.019,.025))));
  m=max(m,1.-smoothstep(.75,1.,length((q-vec2(.022,.050))/vec2(.019,.025))));
  m=max(m,1.-smoothstep(.75,1.,length((q-vec2(.056,.020))/vec2(.019,.024))));
  return m;
}
void main(){
  // 分通道绘制:身体与红薯拆开,红薯独立一遍并带深度偏移,
  // 避免低精度深度缓冲下红薯与身体深度相等被吞掉。
  if(uPass>.5){
    if(uPass>1.5){ if(vW<=.9)discard; }
    else { if(vW>.9)discard; }
  }
  if(uFx.w>.5){ // a whisker: soft-edged ribbon, fading at the tip
    float a=smoothstep(0.,.3,vU.x)*(1.-smoothstep(.7,1.,vU.x))*(1.-.5*vU.y)*.95;
    gl_FragColor=vec4(vec3(1.,.99,.96)*a,a);return;
  }
  // potato taken away: it simply is not drawn; the tummy patch behind it (vCap) shows instead
  if(uCry.z>.5&&vCap<.5&&(vW>.9||vHide>.5))discard;
  // (potato-coloured scraps the weights missed go with it)
  vec2 pe=(vRest.xz-vec2(-.07,-.1))/vec2(.4,.52);
  float h=uFx.y;
  vec3 c=vCap>.5?vec3(.976,.922,.875):texture2D(uTex,vU).rgb;   // the added tummy / paw surfaces are plain tummy fur
  float front=(1.-smoothstep(-.28,-.12,vRest.y));
  // what is fur: everything except the potato (saturated or dark-warm colours)
  float lum=dot(c,vec3(.3,.59,.11));float mx=max(c.r,max(c.g,c.b));float mn=min(c.r,min(c.g,c.b));
  float sat=(mx-mn)/(mx+.001);
  float fur=max(1.-smoothstep(.2,.3,sat),smoothstep(.55,.65,lum)*(1.-smoothstep(.45,.55,sat)));
  // never on the potato (its dark char is as grey as soot, so go by where it is), eyes, nose or mouth
  float inPotato=step(vRest.y,vRest.z>.25?-.5:-.42)*step(-.36,vRest.x)*step(vRest.x,.4)*step(-.55,vRest.z)*step(vRest.z,.4);
  fur*=1.-inPotato*(1.-smoothstep(.42,.5,lum));
  // potato-coloured scraps left around where it sat become tummy fur instead of holes
  if(uCry.z>.5&&vCap<.5&&dot(pe,pe)<1.&&vW<.9&&(fur<.5||lum<.62)&&vRest.y<-.3){c=vec3(.976,.922,.875);fur=1.;}
  // pink toe beans on the paws the cat holds out when its potato is gone
  float bean=max(beans(vec2(-.335,-.012)),beans(vec2(.188,-.022)))*uCry.z*front*smoothstep(.55,.75,vW)*(1.-smoothstep(.86,.92,vW));
  c=mix(c,mix(vec3(.90,.50,.57),vec3(.99,.70,.74),smoothstep(.15,.8,bean)),smoothstep(0.,.25,bean));
  fur*=1.-step(.2,bean);
  // strands stay off the open eyeballs, the nose and the mouth line (closed lids are furry)
  float lids=uFace.y*step(uFace.x,1.5);
  float eyeR=.09*(1.-lids);
  // closed lids are fur all the way across: without this the coloured iris ring underneath counts as
  // "not fur" and shows through as a bald circle around each closed eye
  float eyeD=min(length(vRest.xz-vec2(-.182,.645)),length(vRest.xz-vec2(.137,.565)));
  fur=max(fur,lids*front*(1.-smoothstep(.118,.134,eyeD)));
  float strands=fur*(front<.5?1.:step(eyeR,length(vRest.xz-vec2(-.182,.645)))*step(eyeR,length(vRest.xz-vec2(.137,.565)))*step(.04,length(vRest.xz-vec2(-.05,.497)))*step(.028,length(vRest.xz-vec2(-.068,.412))));
  // the eyeballs and nose keep their own gloss; everything else furry is shaded as fur
  fur*=front<.5?1.:step(eyeR,length(vRest.xz-vec2(-.182,.645)))*step(eyeR,length(vRest.xz-vec2(.137,.565)))*step(.04,length(vRest.xz-vec2(-.05,.497)));
  // ---- face
  vec4 e=patch(uFace.x,0.);c=mix(c,e.rgb,e.a*uFace.y*front);
  vec4 m=patch(uFace.z,1.);c=mix(c,m.rgb,m.a*uFace.w*front);
  vec2 b1=rot(vRest.xz-vec2(-.31,.55),.245)/vec2(.085,.048);
  vec2 b2=rot(vRest.xz-vec2(.285,.468),.245)/vec2(.085,.048);
  float bl=max(1.-smoothstep(.2,1.,length(b1)),1.-smoothstep(.2,1.,length(b2)));
  c=mix(c,vec3(1.,.56,.62),bl*uFx.x*front*.6);
  float t=max(tear(vec2(-.182,.645),-1.),tear(vec2(.137,.565),1.))*front;
  c=mix(c,vec3(.74,.89,1.),t*.9);
  // ---- shell fur: one round, tapering strand per cell; shorter strands end on lower shells
  vec2 g=vU*uFx.z;vec4 rnd=texture2D(uFur,(floor(g)+.5)/256.);
  if(h==0.&&vFade<.4)discard;   // no bare sheet under the feathered edge: real fur is underneath there
  if(h>0.){
    float r=length(fract(g)-.5-(rnd.gb-.5)*mix(.5,.9,vCap));
    if(strands<.5||(rnd.r*.75+.25)*smoothstep(0.,.8,vFade)<h||rnd.b>vFade*1.6||r>.56*(1.-.62*h))discard;
  }
  // roots sit in shadow, tips catch the light; each strand a touch different
  float shade=mix(1.,(.80+.21*pow(h,.7))*(.95+.1*rnd.a),fur);
  vec3 n=normalize(vN);
  float lit=.5+.5*dot(n,normalize(vec3(-.4,-.62,.67)));
  c*=shade*mix(vec3(.88,.83,.84),vec3(1.03,1.02,1.01),smoothstep(.2,.75,lit));
  c*=1.-.05*vDent+vComb*fur*(.05-.16*(1.-h));
  gl_FragColor=vec4(c,1.);
}`;
