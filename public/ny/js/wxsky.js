// Kontrolrum "ny" · wxsky.js – the living sky behind the weather card on Overblik and the hero on the Vejr page (Claude AI, 2026-11-18;
// user: "så det virkelig ligner rigtig vejr der er uden for"). One WebGL canvas, moved into whichever sky is on the screen, so a
// redraw of the page never restarts it. Everything comes from the real weather: the sun's and moon's true place (looking south),
// cloud cover, the high clouds, wind speed and direction, rain in mm/h, snow, visibility, lightning. A change eases in over
// seconds. Without WebGL, on a device that can't keep up, the CSS sky in weather.css stays; with "reduce motion" the sky stands still.
const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
// shared by both passes: the camera (looking south, 100 degrees across, the horizon just under the bottom edge) and the light
const COMMON = `precision highp float;
uniform vec2 uR;uniform vec3 uSun,uMoon;uniform float uPh,uCov,uDark;
const float PI=3.14159265;
float ss(float a,float b,float x){float t=clamp((x-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
vec3 ray(vec2 q){float a=uR.x/uR.y;return normalize(vec3((q.x-.5)*2.38,(q.y+.05)*2.38/a,1.));}
vec3 sunLight(float e){return mix(vec3(1.,.36,.12),vec3(1.,.93,.82),ss(.0,.3,e))*ss(-.08,.02,e);}
vec3 horizon(float e){float d=ss(-.12,.2,e);return mix(vec3(.014,.022,.055),vec3(.6,.73,.88),d);}
`;
// pass 1, small and a few times a second: the clouds, marched through a real volume (flat bases, lit tops, soft edges)
const FRAG_CLOUD = COMMON + `uniform sampler2D uM;uniform vec3 uOff[6];uniform float uGrid,uCell;
const float B=2.,T=3.9;
float n3(vec3 x){vec3 p=floor(x),f=fract(x);f=f*f*(3.-2.*f);vec2 uv=p.xy+vec2(37.,239.)*p.z+f.xy;vec2 g=texture2D(uM,(uv+.5)/256.).gr;return mix(g.x,g.y,f.z);}
float th;
float bil(vec3 q){return 1.-abs(2.*n3(q)-1.);}
// l = how many octaves this pixel can actually show: finer detail fades out with distance, so the far clouds never turn to noise
float field(vec3 p,float l){
  vec3 b=p*1.45,r=vec3(b.z*.8+b.x*.6,b.y,b.z*.6-b.x*.8);
  float f=.52*n3(b-uOff[0])+.25*n3(r*2.+vec3(.31,.17,.73)-uOff[1]);
  float a=clamp(l-1.,0.,1.);
  if(a>0.){f+=a*(.15*bil(b*4.+vec3(.13,.41,.29)-uOff[2])-.06);
    a=clamp(l-2.,0.,1.);
    if(a>0.){f+=a*(.09*bil(r*8.+vec3(.47,.09,.61)-uOff[3])-.04);
      a=clamp(l-3.,0.,1.);
      if(a>0.){f+=a*(.05*bil(b*16.+vec3(.23,.53,.37)-uOff[4])-.022);
        a=clamp(l-4.,0.,1.);
        if(a>0.)f+=a*(.028*bil(r*32.+vec3(.59,.27,.11)-uOff[5])-.012);}}}
  float h=clamp((p.y-B)/(T-B),0.,1.);
  // a flat base, a rounded top: the cloud thins upward
  return (f-th-h*h*.2)*ss(0.,.05,h)*ss(1.,.72,h);
}
void main(){
  // full resolution, a share of the pixels per update: every pixel is sharp and the cost stays that of a small picture
  if(uGrid>1.){vec2 g=floor(mod(gl_FragCoord.xy,uGrid));if(abs(g.x+g.y*uGrid-uCell)>.5)discard;}
  vec2 q=gl_FragCoord.xy/uR;vec3 rd=ray(q);
  vec4 sum=vec4(0.);
  if(rd.y>.012){
    th=.72-.35*uCov-.2*pow(uCov,5.);
    float t0=B/rd.y,t1=min(T/rd.y,62.);
    if(t1>t0){
      float e=uSun.y,day=ss(-.1,.16,e),dt=(t1-t0)/30.,t=t0+dt*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))),px=2.38/uR.x;
      float mu=max(dot(rd,uSun),0.),phase=1.+1.9*pow(mu,7.)+.5*pow(mu,2.);
      vec3 sc=sunLight(e),hz=horizon(e);
      float ml=ss(-.03,.12,uMoon.y)*sin(uPh*PI)*(1.-day);
      vec3 ld=e>-.06?uSun:uMoon;
      vec3 skyAmb=mix(vec3(.011,.016,.034),vec3(.5,.58,.7),day)+vec3(.24,.1,.13)*ss(-.2,-.02,e)*(1.-ss(.1,.32,e));
      for(int i=0;i<30;i++){
        vec3 p=rd*t;
        if(field(p,1.)>-.12){
          float l=clamp(log2(1./(2.9*t*px/sqrt(max(rd.y,.04)))),1.,5.);float d=field(p,l);
          if(d>.003){
            float den=clamp(d*9.,0.,1.),h=clamp((p.y-B)/(T-B),0.,1.);
            float l1=max(field(p+ld*.15,min(l,2.)),0.),l2=max(field(p+ld*.42,1.),0.);
            float sh=exp(-l1*15.-l2*8.),ov=ss(.72,1.,uCov);
            vec3 li=(sc*3.1*sh*mix(phase,1.,ov)+vec3(.5,.58,.78)*ml*.42*sh)*(1.-ov*.8);
            vec3 c=skyAmb*(.42+.95*h)*(1.-.42*den)*(1.+ov*.75)+li*(.3+.7*h);
            c*=mix(1.,mix(.3,.86,ss(0.,.7,h)),uDark);
            c=mix(c,hz*(.9+.1*day),1.-exp(-t*t*.00045));
            float a=(1.-exp(-den*dt*5.))*ss(62.,40.,t);
            sum+=vec4(c*a,a)*(1.-sum.a);
            if(sum.a>.97)break;
          }
        }
        t+=dt;
      }
    }
  }
  gl_FragColor=vec4(sqrt(clamp(sum.rgb/3.,0.,1.)),sum.a);
}`;
// pass 2, every frame at full size: the sky, sun, moon and stars, the clouds laid over them, then fog, rain and snow
const FRAG = COMMON + `uniform sampler2D uN,uC;uniform vec2 uO,uCT;
uniform float uCir,uFog,uFlash,uRain,uSnow,uTilt,uTw,uSw,uSf;uniform vec3 uRT;
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float N(vec2 p){return texture2D(uN,p).r;}
void main(){
  vec2 q=gl_FragCoord.xy/uR;float a=uR.x/uR.y;vec3 rd=ray(q);
  float e=uSun.y,day=ss(-.12,.2,e),night=1.-ss(-.2,-.05,e),up=clamp(rd.y,0.,1.);
  vec3 hor=horizon(e),zen=mix(vec3(.005,.009,.028),vec3(.055,.17,.5),day);
  vec3 col=mix(zen,hor,pow(1.-up,4.5));
  float tw=ss(-.2,-.03,e)*(1.-ss(.1,.34,e));
  float az=dot(normalize(rd.xz),normalize(uSun.xz+1e-4))*.5+.5;
  col+=tw*(vec3(1.,.34,.09)*pow(1.-up,10.)*(.2+1.25*az*az)+vec3(.4,.15,.3)*pow(1.-up,3.)*.24*(.4+az));
  if(night>.01){
    vec2 g=rd.xy/(rd.z+.35)*165.;vec2 c=floor(g);float r=h21(c);
    if(r>.972){vec2 f=fract(g)-.5-(vec2(h11(r*91.),h11(r*37.))-.5)*.6;float m=(r-.972)/.028;
      col+=night*vec3(.84,.9,1.)*ss(.1+.09*m,.0,length(f))*(.22+.8*m*m)*(.75+.25*sin(uTw*6.2832*floor(1.+r*7.)+r*40.));}
    float mm=max(dot(rd,uMoon),0.);
    if(uMoon.y>-.04){
      vec3 mx=normalize(cross(vec3(0.,1.,0.),uMoon)),my=cross(uMoon,mx);vec2 m=vec2(dot(rd,mx),dot(rd,my))/.03;float d=length(m);
      float ill=sin(uPh*PI);col+=night*vec3(.55,.62,.8)*(pow(mm,1800.)*.09+pow(mm,90.)*.035)*(.2+.8*ill);
      if(d<1.&&dot(rd,uMoon)>0.){float s=sqrt(max(1.-m.y*m.y,0.)),k=cos(uPh*2.*PI)*s;float lit=uPh<.5?ss(-.05,.05,m.x-k):ss(-.05,.05,-m.x-k);
        float al=.74+.5*(N(m*.07+.31)-.5)+.34*(N(m*.23+.7)-.5);col=mix(col,vec3(1.,.97,.9)*(.012+al*lit*.9),ss(1.,.94,d)*night);}
    }
  }
  float mu=max(dot(rd,uSun),0.);vec3 sc=sunLight(e);
  col+=sc*(ss(.99968,.99986,mu)*16.+pow(mu,520.)*.7+pow(mu,48.)*.16+pow(mu,6.)*.05);
  // high cirrus: thin ice drawn out along the wind
  if(rd.y>.015&&uCir>.01){vec2 p=rd.xz/(rd.y+.2)*.34;vec2 s=vec2(p.x*.32+p.y*.22,p.y*1.9-p.x*.8);
    float n=.62*N(s*.34+uO)+.38*N(s*1.13+uO*1.7);float pa=ss(.42,.68,N(p*.11+uO*.4));float ca=ss(.56-.1*uCir,.84,n)*pa*uCir*ss(.015,.16,rd.y)*.3;
    col=mix(col,mix(vec3(.05,.06,.09),sc*1.2+vec3(.14),day+tw*.7),ca);}
  // an overcast sky has no blue left
  col=mix(col,mix(vec3(.016,.02,.034),vec3(.5,.55,.62),day)*(1.-uDark*.4),ss(.62,1.,uCov)*.82);
  vec2 tx=1./uCT;vec4 c=.2*(texture2D(uC,q+tx*vec2(1.2,.4))+texture2D(uC,q+tx*vec2(-.4,1.2))+texture2D(uC,q+tx*vec2(-1.2,-.4))+texture2D(uC,q+tx*vec2(.4,-1.2))+texture2D(uC,q));vec3 cl=c.rgb*c.rgb*3.;
  col=col*(1.-c.a)+cl;
  col+=vec3(.68,.74,1.)*uFlash*(.1+1.5*c.a*(.5+N(q*vec2(a,1.)*.5+.2)));
  if(uFog>.005){float b=.25+.65*N(vec2(q.x*a*.14,q.y*.42)+uO*.5)+.3*N(vec2(q.x*a*.41,q.y*1.2)-uO*.8);float fa=clamp(uFog*(.46+.8*pow(1.-q.y,1.7))*(.55+.6*b),0.,1.);
    col=mix(col,mix(vec3(.018,.024,.04),vec3(.66,.7,.74),day)+sc*.05,fa);}
  if(uRain>.004){vec2 u=vec2(q.x*a,q.y);float cs=cos(uTilt),sn=sin(uTilt);u=vec2(cs*u.x-sn*u.y,sn*u.x+cs*u.y);float R=0.;
    for(int i=0;i<3;i++){float fi=float(i),n=150.-fi*44.,L=.1+fi*.07;float x=u.x*n+fi*7.3,id=floor(x);float r=h11(id+fi*57.),r2=h11(id*1.7+fi*13.);
      if(r2<clamp(uRain*(.62-fi*.1),0.,1.)){float y=fract(u.y*(2.7+r*1.7)+(i==0?uRT.x:i==1?uRT.y:uRT.z)+r*9.);
        float s=ss(0.,.012,y)*ss(L,L*.2,y)*ss(.5,.0,abs(fract(x)-.5)*(2.6-fi*.7));R+=s*(.075+fi*.075);}}
    col+=R*mix(vec3(.16,.19,.25),vec3(.8,.86,.95),day*.8+.2);
    col=mix(col,mix(vec3(.018,.022,.036),vec3(.44,.49,.56),day),clamp(uRain*.26,0.,.26)*(.55+.45*(1.-q.y)));}
  if(uSnow>.004){vec2 u=vec2(q.x*a,q.y);float S=0.;
    for(int i=0;i<3;i++){float fi=float(i),n=20.+fi*15.;vec2 v=u*n;v.y+=uSf*n*(1.4-fi*.25);v.x+=v.y*uTilt*.6;vec2 id=floor(v);float r=h21(id+fi*11.);
      if(r<clamp(uSnow*(.72+fi*.14),0.,1.)){vec2 f=fract(v)-.5;f.x+=sin(uSw*6.2832*floor(1.+r*3.)+r*40.)*.2+(h11(r*31.)-.5)*.42;f.y+=(h11(r*77.)-.5)*.5;
        S+=ss(.13-fi*.025,.01,length(f))*(.95-fi*.24);}}
    col+=S*mix(vec3(.17,.2,.27),vec3(.93),day*.85+.15)*.8;}
  col=col*(1.+col*.16)/(1.+col*.78);col=pow(max(col,0.),vec3(.4545));
  gl_FragColor=vec4(col+(h21(gl_FragCoord.xy)-.5)/170.,1.);
}`;

// tileable smooth noise, four independent channels, 16 cells across the tile
let noiseCache = null;
function noiseTex() {
  if (noiseCache) return noiseCache;
  const S = 256; const C = 16; const out = new Uint8Array(S * S * 4); let seed = 20261118;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let ch = 0; ch < 4; ch++) {
    const g = Array.from({ length: C * C }, () => { const a = rnd() * Math.PI * 2; return [Math.cos(a), Math.sin(a)]; });
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const px = (x / S) * C; const py = (y / S) * C; const ix = Math.floor(px); const iy = Math.floor(py); const fx = px - ix; const fy = py - iy;
      const dot = (i, j) => { const v = g[((iy + j) % C) * C + ((ix + i) % C)]; return v[0] * (fx - i) + v[1] * (fy - j); };
      const u = fade(fx); const v = fade(fy);
      const n = (dot(0, 0) * (1 - u) + dot(1, 0) * u) * (1 - v) + (dot(0, 1) * (1 - u) + dot(1, 1) * u) * v;
      out[(y * S + x) * 4 + ch] = Math.max(0, Math.min(255, Math.round((n * 1.45 + 0.5) * 255)));
    }
  }
  noiseCache = { S, out }; return noiseCache;
}

// white noise for the volume: green = this layer, red = the next one (the classic trick for 3D noise from one 2D texture)
let volCache = null;
function volTex() {
  if (volCache) return volCache;
  const S = 256; const g = new Uint8Array(S * S); let seed = 77123;
  for (let i = 0; i < g.length; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; g[i] = seed >>> 24; }
  const out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = (y * S + x) * 4; out[i] = g[((y + 239) & 255) * S + ((x + 37) & 255)]; out[i + 1] = g[y * S + x]; out[i + 3] = 255; }
  volCache = { S, out }; return volCache;
}

// ---------- where the sun and the moon are (the moon: low precision, a degree or two; Denmark's latitude is enough for a picture) ----------
const RAD = Math.PI / 180;
const dirOf = (el, az) => { const e = el * RAD; const a = (az - 180) * RAD; return [-Math.sin(a) * Math.cos(e) * -1, Math.sin(e), Math.cos(a) * Math.cos(e)]; };
export function moonAt(t = Date.now(), lat = 56, lon = 10) {
  const d = t / 86400000 - 10957.5;                                    // days since J2000
  const L = (218.316 + 13.176396 * d) * RAD; const M = (134.963 + 13.064993 * d) * RAD; const F = (93.272 + 13.22935 * d) * RAD;
  const lam = L + 6.289 * RAD * Math.sin(M); const bet = 5.128 * RAD * Math.sin(F); const eps = 23.44 * RAD;
  const ra = Math.atan2(Math.sin(lam) * Math.cos(eps) - Math.tan(bet) * Math.sin(eps), Math.cos(lam));
  const dec = Math.asin(Math.sin(bet) * Math.cos(eps) + Math.cos(bet) * Math.sin(eps) * Math.sin(lam));
  const H = (280.16 + 360.9856235 * d + lon) * RAD - ra; const ph = lat * RAD;
  const el = Math.asin(Math.sin(ph) * Math.sin(dec) + Math.cos(ph) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(ph) - Math.tan(dec) * Math.cos(ph)) + Math.PI;
  const syn = 29.530588853; const phase = (((t / 86400000 - 10962.76) % syn) + syn) % syn / syn;   // 0 new · .5 full
  return { el: el / RAD, az: az / RAD, phase };
}

// ---------- real weather → the sky's numbers ----------
export function skyTargets(w = {}) {
  const c = w.condition || ''; const rainy = ['rainy', 'pouring', 'lightning-rainy', 'snowy-rainy'].includes(c); const snowy = ['snowy', 'snowy-rainy', 'hail'].includes(c);
  const storm = c === 'lightning' || c === 'lightning-rainy';
  const byCond = { sunny: 5, 'clear-night': 5, partlycloudy: 45, cloudy: 96, fog: 85, rainy: 94, pouring: 100, snowy: 94, 'snowy-rainy': 96, hail: 96, lightning: 92, 'lightning-rainy': 100, windy: 40, 'windy-variant': 70 }[c] ?? 50;
  let cover = Number.isFinite(w.cloud) ? w.cloud : byCond;
  if (rainy || snowy || storm) cover = Math.max(cover, 88);
  const mm = Number.isFinite(w.rain) ? w.rain : 0;
  const rate = Math.max(mm, c === 'pouring' || c === 'lightning-rainy' ? 5 : rainy || snowy ? 0.7 : 0);
  const cold = Number.isFinite(w.temp) && w.temp <= 0.5;
  const snow = snowy || (rate > 0 && cold) ? Math.min(1, 0.3 + rate / 3) : 0;
  const rain = rate > 0 && (!snowy || c === 'snowy-rainy') && !cold ? Math.min(1, 0.16 + Math.sqrt(rate) * 0.34) : 0;
  const vis = Number.isFinite(w.vis) ? w.vis : 30;
  const fog = Math.max(c === 'fog' ? 0.72 : 0, Math.min(0.85, Math.max(0, (7 - vis) / 7) ** 1.5));
  const hi = Number.isFinite(w.high) ? w.high / 100 : cover < 60 ? 0.3 : 0.1;
  const wind = Number.isFinite(w.wind) ? w.wind : 3; const gust = Number.isFinite(w.gust) ? w.gust : wind;
  return { cov: Math.min(1, cover / 100), cir: Math.min(1, hi * (1 - Math.min(1, cover / 100) * 0.55)), dark: storm ? 1 : Math.min(1, rate > 0 ? 0.42 + rate / 5 : cover > 90 ? 0.18 : 0),
    fog, rain, snow, wind, gust, bearing: Number.isFinite(w.bearing) ? w.bearing : 250, storm: storm || (w.lightning || 0) > 0 };
}

// ---------- the renderer ----------
export function createSky(canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: true });
  if (!gl) return null;
  const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT); if (!hp || hp.precision < 16) return null;
  let P = null; let C = null; let fb = null; let cloudTex = null; let fw = 0; let fh = 0; let fresh = true; let since = 1;
  const program = (fs, names) => {
    const sh = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(pr, 0, 'a'); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    return { pr, u: Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(pr, n)])) };
  };
  const texture = (unit, S, data, mip) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, data); if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT); };
  const setup = () => {
    const base = ['uR', 'uSun', 'uMoon', 'uPh', 'uCov', 'uDark'];
    C = program(FRAG_CLOUD, [...base, 'uM', 'uGrid', 'uCell']); C.u.uOff = gl.getUniformLocation(C.pr, 'uOff[0]');
    P = program(FRAG, [...base, 'uN', 'uC', 'uO', 'uCT', 'uCir', 'uFog', 'uFlash', 'uRain', 'uSnow', 'uTilt', 'uTw', 'uSw', 'uSf', 'uRT']);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const n = noiseTex(); texture(0, n.S, n.out, true); const v = volTex(); texture(1, v.S, v.out, false);
    gl.activeTexture(gl.TEXTURE2); cloudTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, cloudTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    fb = gl.createFramebuffer(); fw = 0; fh = 0; fresh = true;
    gl.useProgram(C.pr); gl.uniform1i(C.u.uM, 1); gl.useProgram(P.pr); gl.uniform1i(P.u.uN, 0); gl.uniform1i(P.u.uC, 2);
  };
  setup();
  const off = [11.3, 40.7, 87.1]; const cir = [0.37, 0.71]; const OF = new Float32Array(18);   // the wind's travel through the volume
  const clk = { rain: [0, 0, 0], sf: 0, sw: 0, tw: 0, cell: 0 };
  let grid = 2; let fbScale = 1;                                        // detail(): what a slower device gives up, sharpness last
  const fr = (x) => x - Math.floor(x); const wrap = (x) => x - 256 * Math.floor(x / 256);
  const shared = (p, s, w, h) => { gl.uniform2f(p.u.uR, w, h); gl.uniform3fv(p.u.uSun, s.sun); gl.uniform3fv(p.u.uMoon, s.moon); gl.uniform1f(p.u.uPh, s.phase); gl.uniform1f(p.u.uCov, s.cov); gl.uniform1f(p.u.uDark, s.dark); };
  return {
    gl,
    // dt = seconds since the last frame; s = the eased state
    draw(dt, s) {
      if (gl.isContextLost()) return;
      // real wind, speeded up about six times: slow enough to feel like the sky, fast enough to see it move
      const v = (0.012 + s.wind * 0.007) * 0.62; const b = s.bearing * RAD;
      off[0] += Math.sin(b) * v * dt; off[2] += Math.cos(b) * v * dt; off[1] += 0.009 * dt;
      // each octave wraps at the noise's own period of 256, so the drift runs for ever without a jump or a loss of precision
      for (let k = 0; k < 6; k++) { const m = 2 ** k; const odd = k % 2 === 1; OF[k * 3] = wrap((odd ? off[2] * 0.8 + off[0] * 0.6 : off[0]) * m); OF[k * 3 + 1] = wrap(off[1] * m); OF[k * 3 + 2] = wrap((odd ? off[2] * 0.6 - off[0] * 0.8 : off[2]) * m); }
      cir[0] = fr(cir[0] + Math.sin(b) * v * 0.012 * dt); cir[1] = fr(cir[1] + Math.cos(b) * v * 0.012 * dt);
      clk.rain = clk.rain.map((x, i) => fr(x + dt * (6.4 - i * 1.5))); clk.sf = fr(clk.sf + dt * 0.022); clk.sw = fr(clk.sw + dt / 9); clk.tw = fr(clk.tw + dt / 24);
      const w = canvas.width; const h = canvas.height;
      const tw = Math.max(120, Math.min(1600, Math.round(w * fbScale))); const th = Math.max(60, Math.round((tw * h) / w));
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, cloudTex);
      if (tw !== fw || th !== fh) { fw = tw; fh = th; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cloudTex, 0); fresh = true; }
      since += dt;
      if (fresh || since >= 0.09) {                                     // the clouds move slowly: about 11 updates a second, blended into the last
        since = 0; const cells = grid * grid; clk.cell = (clk.cell + (grid === 2 ? 3 : grid === 3 ? 4 : 7)) % cells;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, fw, fh); gl.useProgram(C.pr); shared(C, s, fw, fh);
        gl.uniform3fv(C.u.uOff, OF); gl.uniform1f(C.u.uGrid, fresh ? 1 : grid); gl.uniform1f(C.u.uCell, clk.cell);
        if (fresh) gl.disable(gl.BLEND); else { gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, 0.55); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); }
        gl.bindTexture(gl.TEXTURE_2D, null); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindTexture(gl.TEXTURE_2D, cloudTex); gl.disable(gl.BLEND); fresh = false;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.useProgram(P.pr); shared(P, s, w, h);
      gl.uniform2f(P.u.uO, cir[0], cir[1]); gl.uniform2f(P.u.uCT, fw, fh);
      for (const [u, x] of [['uCir', s.cir], ['uFog', s.fog], ['uFlash', s.flash], ['uRain', s.rain], ['uSnow', s.snow], ['uTilt', s.tilt], ['uTw', clk.tw], ['uSw', clk.sw], ['uSf', clk.sf]]) gl.uniform1f(P.u[u], x);
      gl.uniform3fv(P.u.uRT, clk.rain);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    // 0 = the best; each step costs less: fewer pixels per update first, a smaller cloud picture only at the very end
    detail(level) { grid = [2, 3, 4, 4, 4][level] ?? 4; fbScale = [1, 1, 1, 0.75, 0.55][level] ?? 0.55; },
    restore: setup,
  };
}

// the eased state towards the targets (the sun's place from HA, the moon from the clock)
export function stateFrom(sun, t, tg) {
  const m = moonAt(t);
  return { sun: dirOf(sun.el, sun.az), moon: dirOf(m.el, m.az), phase: m.phase, cov: tg.cov, cir: tg.cir, dark: tg.dark, fog: tg.fog, rain: tg.rain, snow: tg.snow, wind: tg.wind, bearing: tg.bearing, flash: 0,
    tilt: Math.max(-0.42, Math.min(0.42, Math.sin(tg.bearing * RAD) * Math.min(1, tg.gust / 16) * 0.42)), storm: tg.storm };
}

// the sun from the clock, for a user without Home Assistant's sun.sun (a degree or two off – a picture, not an almanac)
export function sunAt(t = Date.now(), lat = 56, lon = 10) {
  const d = t / 86400000 - 10957.5; const g = (357.529 + 0.98560028 * d) * RAD; const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD; const eps = 23.44 * RAD;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(L), Math.cos(L)); const dec = Math.asin(Math.sin(eps) * Math.sin(L));
  const H = (280.16 + 360.9856235 * d + lon) * RAD - ra; const ph = lat * RAD;
  const el = Math.asin(Math.sin(ph) * Math.sin(dec) + Math.cos(ph) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(ph) - Math.tan(dec) * Math.cos(ph)) + Math.PI;
  return { el: el / RAD, az: az / RAD };
}

// ---------- the page side: one canvas, moved to the sky on the screen ----------
// params() → { sun: {el, az} | null, weather: {...skyTargets input} } | null
export function startSky(params) {
  if (typeof document === 'undefined' || startSky.on) return; startSky.on = true;
  try { if (sessionStorage.getItem('kr-sky-off')) return; } catch { /* private mode */ }
  const canvas = document.createElement('canvas'); canvas.className = 'ws-gl'; canvas.setAttribute('aria-hidden', 'true');
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let sky = null; let dead = false; let lost = false; let host = null; let picked = 0; let cur = null; let goal = null; let goalAt = 0; let last = 0; let drawn = 0;
  let level = 0; let win = 0; let winN = 0; let slow = 0; let nextFlash = 0; let flash = 0; let echo = 0;
  const off = (keep) => { dead = true; canvas.remove(); host?.classList.remove('gl'); host = null; if (keep) { try { sessionStorage.setItem('kr-sky-off', '1'); } catch { /* private mode */ } } };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { try { sky.restore(); lost = false; } catch { off(false); } });
  const pick = () => { let best = null; let area = 0; for (const el of document.querySelectorAll('.wsky')) { const r = el.getBoundingClientRect(); const v = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) * Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)); if (v > area) { area = v; best = el; } } return best; };
  const size = () => { const r = host.getBoundingClientRect(); const k = Math.min(devicePixelRatio || 1, 2, 2400 / Math.max(1, r.width)); const w = Math.max(2, Math.round(r.width * k)); const h = Math.max(2, Math.round(r.height * k)); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } };
  const read = (now) => { const p = params(); if (!p) return null; const t = Date.now(); return stateFrom(p.sun || sunAt(t), t, skyTargets(p.weather || {})); };
  const frame = (now) => {
    if (dead) return; requestAnimationFrame(frame);
    if (document.hidden || lost) { last = 0; return; }
    if (now - picked > 500 || (host && !host.isConnected)) {
      picked = now; const t = pick();
      if (t !== host) { host?.classList.remove('gl'); host = t; last = 0; }
      if (!host) { canvas.remove(); return; }
      if (!sky) { try { sky = createSky(canvas); } catch (e) { console.warn('wxsky', e.message); sky = null; } if (!sky) { off(false); return; } }
      if (canvas.parentElement !== host || host.lastElementChild !== canvas) { host.appendChild(canvas); last = 0; }
      host.classList.add('gl');
    }
    if (!host || !sky) return;
    if (!goal || now - goalAt > 4000) { goal = read(now); goalAt = now; if (!goal) return; }
    const moving = !still?.matches; const busy = (cur?.rain || 0) + (cur?.snow || 0) > 0.02;
    if (last && now - last < (moving ? (busy ? 15 : 31) : 20000)) return;
    const real = last ? now - last : 0; const dt = Math.min(0.25, real / 1000); last = now;
    if (!cur || now - drawn > 30000) cur = { ...goal }; drawn = now;   // away for a while: no slow catching up on return
    const k = 1 - Math.exp(-dt / 7);                                   // a change in the weather settles over about seven seconds
    for (const n of ['cov', 'cir', 'dark', 'fog', 'rain', 'snow', 'wind', 'tilt', 'phase']) cur[n] += (goal[n] - cur[n]) * k;
    cur.bearing = (cur.bearing + (((goal.bearing - cur.bearing + 540) % 360) - 180) * k + 360) % 360;
    cur.sun = cur.sun.map((v, i) => v + (goal.sun[i] - v) * k); cur.moon = cur.moon.map((v, i) => v + (goal.moon[i] - v) * k);
    // lightning only when there really is some: a bright stroke and a dimmer echo
    if (goal.storm && moving) { if (now > nextFlash) { flash = 1; echo = now + 130; nextFlash = now + 5000 + Math.random() * 15000; } if (echo && now > echo) { flash = 0.7; echo = 0; } }
    flash *= Math.exp(-dt * 7); cur.flash = flash;
    size(); sky.draw(moving ? dt : 0, cur); canvas.style.opacity = '1';
    // keep it smooth and sharp: the screen is always drawn at full resolution; a slower device refreshes the clouds in smaller shares
    if (moving && real > 0 && real < 250) { win += real; winN += 1;
      if (winN >= 45) { const avg = win / winN; win = 0; winN = 0; const want = busy ? 22 : 40;
        if (avg > want) { slow += 1; if (level < 4) { level += 1; sky.detail(level); } else if (avg > 80 && slow > 8) off(true); } } }
  };
  requestAnimationFrame(frame);
}
