/* The water: one full-screen shader. It draws the sky, the waterline and the
   depth below it, and redraws the headline so the part under water refracts.
   The last headline comes out of the water wet, and drips until it is dry.
   The real headline stays in the page; without WebGL2 the CSS version shows. */
(() => {
  const canvas = document.getElementById('water');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
  const $ = q => document.querySelector(q), $$ = q => [...document.querySelectorAll(q)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const DEEPEST = 40, METRES = 9; // metres; one screen near the surface is nine

  // The dive plan: [scroll position, depth in metres]. Rebuilt when the page changes size.
  let plan = [[0, 0]], W = 0, H = 0, end = 0, lineDoc = 0, lineEnd = 0, cross = 0, turn = 0;
  const survey = () => {
    W = innerWidth; H = innerHeight;
    const y = q => $(q).getBoundingClientRect().top + scrollY;
    end = Math.max(1, document.documentElement.scrollHeight - H);
    lineDoc = y('.sea') + parseFloat(getComputedStyle($('.hero .line')).fontSize) * .21;
    lineEnd = y('footer') - end;
    cross = end - H;
    turn = y('#stop') - H * 1.3;
    plan = [[0, 0], [lineDoc, 0], [lineDoc + H, METRES], [y('#work') + H, 18],
      [y('#career'), 36], [turn, DEEPEST], [y('#stop') - H * .1, 5], [cross - H * .1, 5], [cross + H * .12, 0], [end, 0]];
    for (let i = 1; i < plan.length; i++) plan[i][0] = Math.max(plan[i][0], plan[i - 1][0] + 1);
  };
  const depthAt = s => {
    for (let i = 1; i < plan.length; i++) if (s <= plan[i][0]) {
      const [a, m] = plan[i - 1], [b, n] = plan[i];
      return m + (n - m) * Math.max(0, s - a) / (b - a);
    }
    return 0;
  };
  // Where the waterline is on screen: at the hero, and again at the end, falling as you rise.
  const lineAt = s => s < turn ? lineDoc - s
    : s < cross ? s - cross - 60
    : -60 + (lineEnd + 60) * (s - cross) / (end - cross);

  const gauge = $('.gauge'), marks = $$('.gauge a'), wet = $$('.wet');
  const spot = s => [40 - depthAt(s) / DEEPEST * 36, Math.min(1, s / end) * gauge.clientHeight];
  const chart = () => {
    let d = '';
    for (let i = 0; i <= 90; i++) d += (i ? 'L' : 'M') + spot(end * i / 90).map(n => n.toFixed(1)).join(' ');
    $('.gauge path').setAttribute('d', d);
    for (const a of marks) {
      const [x, y] = spot(Math.min(end, a.hash === '#contact' ? end : $(a.hash).getBoundingClientRect().top + scrollY));
      a.style.left = x + 'px'; a.style.top = y + 'px';
    }
  };
  const track = () => {
    const s = scrollY, line = lineAt(s), dot = gauge.lastElementChild, [x, y] = spot(s);
    dot.style.left = x + 'px'; dot.style.top = y + 'px';
    dot.dataset.m = depthAt(s).toFixed(1) + ' m';
    gauge.classList.toggle('on', s > lineDoc * .7);
    gauge.classList.toggle('dry', s > cross && line > H * .5);
    for (const e of wet) e.classList.toggle('dry', s > cross && line > e.getBoundingClientRect().top + e.offsetHeight * .5);
  };
  const measure = () => { survey(); chart(); track(); };
  addEventListener('scroll', track, { passive: true });
  measure();
  if (!gl) { new ResizeObserver(measure).observe(document.body); return; }

  const VERT = `#version 300 es
  void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1.,0,1); }`;

  const FRAG = `#version 300 es
  precision highp float;
  uniform vec2 uRes; uniform float uScale, uTime, uLine, uTop, uScroll, uDrip; // uDrip: width of a rivulet in css px, 0 for none
  uniform vec4 uBox;            // headline box in css px: x, y, w, h
  uniform vec3 uPointer;        // x, y, energy
  uniform sampler2D uText, uWave;
  out vec4 o;

  // Integer hash: a float one drifts between neighbouring cells on some GPUs and shows seams.
  float hash(vec2 p){
    uvec2 q=uvec2(ivec2(floor(p)))*uvec2(1597334673u,3812015801u);
    uint n=(q.x^q.y)*1597334673u; n^=n>>15; n*=2246822519u; n^=n>>13;
    return float(n>>8)/16777215.;
  }
  float noise(vec2 p){
    vec2 i=floor(p), f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y);
  }
  float swell(vec2 p){
    float t=uTime;
    return noise(p+vec2(t*.22,t*.12))*.55 + noise(p*2.1+vec2(-t*.3,t*.2))*.29 + noise(p*4.3+vec2(t*.4,-t*.25))*.16;
  }
  float wave(float x){
    float f = x/uRes.x*255.; int i = int(clamp(f,0.,254.));
    return mix(texelFetch(uWave,ivec2(i,0),0).r, texelFetch(uWave,ivec2(i+1,0),0).r, clamp(f-float(i),0.,1.));
  }
  vec3 sky(float y){ // 0 at the horizon, 1 at the top
    return mix(vec3(.945,.955,.915), vec3(.70,.835,.86), smoothstep(0.,1.,y));
  }
  vec3 sea(float d){ // d: screens below the surface
    vec3 c = mix(vec3(.085,.50,.535), vec3(.035,.335,.39), smoothstep(0.,.32,d));
    c = mix(c, vec3(.026,.20,.29), smoothstep(.25,.95,d));
    c = mix(c, vec3(.016,.11,.18), smoothstep(1.,2.3,d));
    return mix(c, vec3(.007,.035,.062), smoothstep(2.2,3.3,d));
  }
  float ink(vec2 p){
    vec2 q=(p-uBox.xy)/uBox.zw;
    if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) return 0.;
    return texture(uText,q).r;
  }

  // The skin of water on a letter, as a height: rivulets with a heavy head and a thinning tail, and beads that stay.
  float cap(float d){ d=max(0.,1.-d*d); return d*d; }
  float skin(vec2 q, float w){ // q: in rivulet widths
    float i=floor(q.x), r=hash(vec2(i,3.)), h=0.;
    float x=q.x-i-.5-(noise(vec2(i*7.3,q.y*.4))-.5)*.55;
    float creep=uTime*(.16+.34*r)*(.35+w)+noise(vec2(i*3.1,uTime*.9))*.12; // catches, then slips
    float t=fract(q.y/7.-creep+r*17.);
    h+=step(hash(vec2(i,11.)),w*1.5+.1)*smoothstep(.1,.95,t)*smoothstep(1.,.965,t)*cap(x/(.17+.17*smoothstep(.8,.96,t)));
    vec2 b=q*1.7, c=floor(b); float n=hash(c+40.);
    vec2 o=vec2(hash(c+7.),hash(c+19.))*.5+.25;
    h+=step(n,min(w*1.2,.3))*.7*cap(length(b-c-o)/(.17+.16*fract(n*37.)));
    return h+w*w*.9*noise(vec2(q.x*.8,q.y*.22-uTime*2.6));
  }
  // Text fresh out of the water, drying from the top down.
  vec3 soaked(vec3 col, vec2 p){
    const vec3 INK=vec3(.016,.145,.18);
    vec2 q=(p-uBox.xy)/uBox.zw;
    if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) return col;
    vec2 m=texture(uText,q).rg; float k=m.r, small=max(0.,m.g-m.r);
    if(uDrip<=0.||k+small<.004) return mix(col,INK,k);
    float row=q.y*254.; int i=int(row);
    float w=mix(texelFetch(uWave,ivec2(i,1),0).r,texelFetch(uWave,ivec2(i+1,1),0).r,fract(row));
    // small text is drawn by the page: here is only the water held around it
    float under=max(0.,small-max(0.,texture(uText,q+vec2(0,1.6)/uBox.zw).g));
    col=mix(col,vec3(.36,.60,.63),small*.16*smoothstep(.04,.5,w));
    col+=vec3(.10,.13,.12)*under*smoothstep(.04,.4,w);
    if(k<=0.||w<.02) return mix(col,INK,k);
    vec2 g=(p-uBox.xy)/uDrip; float e=.06;
    float h=skin(g,w), hx=skin(g+vec2(e,0),w)-h, hy=skin(g+vec2(0,e),w)-h;
    vec3 n=normalize(vec3(-hx/e,-hy/e,1.6));
    float edge=1.-texture(uText,q-vec2(1.4)/uBox.zw).r;
    vec3 body=INK*(1.-.25*w)+vec3(.02,.13,.15)*min(h,1.);
    body+=vec3(.50,.72,.74)*pow(max(0.,dot(n,normalize(vec3(.25,.75,.55)))),5.)*min(1.,h*2.5)*.85; // sky, seen through the lower side
    body+=vec3(.95,1.,.98)*pow(max(0.,dot(n,normalize(vec3(-.45,-.6,.75)))),26.)*min(1.,h*3.)*1.1;
    body+=vec3(.40,.60,.62)*edge*w*.6;
    return mix(col,body,k);
  }

  void main(){
    vec2 p = vec2(gl_FragCoord.x, uRes.y*uScale-gl_FragCoord.y)/uScale;
    float W=uRes.x, H=uRes.y, sunX=W*.74;
    float line = uLine + wave(p.x);
    vec3 col;

    if(p.y < line){
      float band = min(H*.088,W*.075), hor = uLine-band;
      col = sky(clamp((hor-p.y)/(H*.62),0.,1.));
      vec2 s = (p-vec2(sunX,hor-H*.05))/H;
      col = mix(col, vec3(1.,.925,.80), .85*exp(-dot(s,s)*8.));
      if(p.y > hor){
        float q=(p.y-hor)/band, z=1./(q+.045);
        vec2 w=vec2((p.x-W*.5)/H*z*2.4, z*3.2);
        float e=.12, n=swell(w), nx=swell(w+vec2(e,0))-n, ny=swell(w+vec2(0,e))-n;
        float tilt=clamp(.5+ny*3.4,0.,1.);
        vec3 refl=sky(clamp(.15+tilt*.8,0.,1.));
        vec3 body=mix(vec3(.50,.70,.72),vec3(.20,.49,.53),q);
        float fres=mix(.92,.26,smoothstep(0.,1.,q));
        vec3 top=mix(body,refl,clamp(fres+(tilt-.5)*.9,0.,1.));
        float g=exp(-pow((p.x-sunX)/(W*(.05+.13*q)),2.));
        top+=vec3(1.,.87,.62)*g*smoothstep(.05,.13,nx+ny*.6)*.75;
        col=mix(col,top,smoothstep(0.,.10,q));
      }
      float edge=line-p.y;
      col*=1.-.28*exp(-edge/2.2);
      col=mix(col,vec3(.62,.86,.84),.8*exp(-edge*edge*1.6));
      col=soaked(col, p);
    } else {
      float below=p.y-line, d=uTop+(p.y-max(line,0.))/H*mix(1.,.3,smoothstep(.2,1.2,uTop));
      col=sea(d);
      vec2 src=vec2(sunX,uLine-H*.55), v=p-src;
      float a=atan(v.x,v.y);
      float ray=noise(vec2(a*9.+uTime*.05,uTime*.07))*noise(vec2(a*23.-uTime*.08,3.+uTime*.05));
      col+=vec3(.30,.60,.52)*smoothstep(.16,.62,ray)*exp(-d*1.55)*(.35+.65*exp(-abs(a)*1.5))*.46;

      // the underside of the surface: a bright, broken mirror
      float u=noise(vec2(p.x*.013+uTime*.12, below*.05-uTime*.25));
      col+=vec3(.34,.62,.56)*exp(-below/(H*.022))*(.25+u);

      // two layers of drifting particles, only where it gets dark
      float dark=smoothstep(.35,1.4,d);
      if(dark>0.) for(int k=0;k<2;k++){
        float s=k==0?74.:128.;
        vec2 g=p/s+vec2(sin(uTime*.07+float(k))*.4,-uTime*(.035+.03*float(k)))+float(k)*7.3;
        g.y-=uScroll/s*(k==0?.35:.15);
        vec2 id=floor(g), f=fract(g)-.5;
        vec2 c=vec2(hash(id),hash(id+91.))*.7-.35;
        float r=length(f-c)*s;
        col+=vec3(.55,.78,.76)*dark*smoothstep(1.9,.2,r)*(.12+.5*hash(id+37.));
      }

      // refraction: strongest just below the line, stirred by the pointer
      vec2 m=p-uPointer.xy; float stir=exp(-dot(m,m)/22000.)*uPointer.z;
      vec2 bend=vec2(noise(vec2(p.y*.030-uTime*.55,p.x*.004+uTime*.1))-.5,
                     (noise(vec2(p.x*.014+uTime*.35,p.y*.012))-.5)*.7);
      bend*=(8.+12.*exp(-below/(H*.03))+34.*stir)*min(1.,W/1200.+.15);
      vec3 t=vec3(ink(p+bend*1.10),ink(p+bend),ink(p+bend*.90));
      col=mix(col,vec3(.93,.985,.965),t);
      col+=vec3(.95,1.,.94)*exp(-pow((below-1.)/1.3,2.))*.55;
    }
    col+=(hash(gl_FragCoord.xy+floor(uTime*60.))-.5)/160.;
    o=vec4(col,1);
  }`;

  // Drops: x, y, radius, then speed when falling or length when still hanging from an edge.
  const DROP_VERT = `#version 300 es
  layout(location=0) in vec4 d; layout(location=1) in float hang;
  uniform vec2 uRes; uniform float uScale; out float vHalf, vLong, vHang;
  void main(){
    vHang=hang; vLong=hang>0.?0.:d.w*.007/d.z;     // a falling drop smears over the exposure
    vHalf=hang>0.?hang*.5+1.7:1.15+vLong;
    vec2 c=d.xy+vec2(0,hang*d.z*.5);
    gl_Position=vec4(c.x/uRes.x*2.-1., 1.-c.y/uRes.y*2., 0, 1); gl_PointSize=2.*vHalf*d.z*uScale;
  }`;
  const DROP_FRAG = `#version 300 es
  precision highp float; in float vHalf, vLong, vHang; out vec4 o;
  float shape(vec2 p){
    if(vHang<=0.) return length(vec2(p.x,max(abs(p.y)-vLong,0.)))-1.;
    float bulb=length(p-vec2(0,vHang*.5))-1.;
    vec2 b=(p+vec2(0,vHang*.5))/vec2(1.45,.32);
    float base=(length(b)-1.)*.32, h=max(1.1-abs(bulb-base),0.)/1.1;
    return min(bulb,base)-h*h*1.1*.25;             // surface tension: the two pull into one neck
  }
  void main(){
    vec2 p=(gl_PointCoord*2.-1.)*vHalf;
    float d=shape(p), px=fwidth(d), a=smoothstep(px,-px,d);
    if(vHang>0.) a*=smoothstep(-.2,.05,p.y+vHang*.5); // the letter covers what is above its edge
    vec2 q=vec2(p.x,vHang>0.?p.y-vHang*.5:p.y/(1.+vLong));
    // a drop is a lens: the sky shows at its foot, the sea at its head
    vec3 c=mix(vec3(.10,.34,.38),vec3(.90,.96,.93),smoothstep(-.55,.75,q.y));
    float rim=smoothstep(-.5,0.,d)/(1.+.8*vLong), end=smoothstep(1.15+vLong,.4,abs(p.y));
    c=mix(c,vec3(.07,.27,.32),rim*.6);
    c+=smoothstep(.34,.1,length(q-vec2(-.32,-.36)))*.8;
    o=vec4(min(c,1.),1)*a*mix(.55,.85,rim)*(vHang>0.?1.:end)/(1.+.3*vLong);
  }`;

  // Compile off the main thread where the browser can, and only then carry on.
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const [prog, dropProg] = [[VERT, FRAG], [DROP_VERT, DROP_FRAG]].map(pair => {
    const prog = gl.createProgram();
    pair.forEach((src, i) => {
      const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
    });
    gl.linkProgram(prog);
    return prog;
  });
  const compiled = new Promise(done => {
    const poll = () => !parallel || gl.isContextLost() || [prog, dropProg].every(p => gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR)) ? done() : setTimeout(poll, 30);
    poll();
  });

  const start = () => {
    for (const p of [prog, dropProg]) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return console.error(gl.getProgramInfoLog(p));
    const plain = gl.createVertexArray(), dropArray = gl.createVertexArray(), MOST = 900, SIZE = 5;
    const drops = [], dropData = new Float32Array(MOST * SIZE);
    gl.bindVertexArray(dropArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, dropData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, SIZE * 4, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, SIZE * 4, 16);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const D = { res: gl.getUniformLocation(dropProg, 'uRes'), scale: gl.getUniformLocation(dropProg, 'uScale') };
    gl.useProgram(prog);
    const U = Object.fromEntries(['uRes','uScale','uTime','uLine','uTop','uScroll','uDrip','uBox','uPointer','uText','uWave'].map(n => [n, gl.getUniformLocation(prog, n)]));
    gl.uniform1i(U.uText, 0); gl.uniform1i(U.uWave, 1);

    const texture = (unit, filter) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter);
    };
    // Two headlines meet the water: the first and the last.
    const titles = [$$('.hero .line'), $$('.contact .line')].map(lines => {
      texture(0, gl.LINEAR);
      return { lines, tex: gl.getParameter(gl.TEXTURE_BINDING_2D), box: [0, 0, 1, 1] };
    });
    texture(1, gl.NEAREST);

    // The surface is a row of 256 springs, so the pointer makes real ripples.
    const N = 256, h = new Float32Array(N), v = new Float32Array(N), out = new Float32Array(N * 2);
    const wetness = out.subarray(N).fill(1); // second row: how wet the last headline is, top to bottom
    const push = (x, force, width) => {
      const c = x / W * N, r = width / W * N;
      for (let i = Math.max(0, c - r * 3 | 0); i < Math.min(N, c + r * 3); i++) v[i] += force * Math.exp(-(((i - c) / r) ** 2));
    };
    const step = () => {
      for (let i = 0; i < N; i++) {
        const l = h[i ? i - 1 : 0], r = h[i < N - 1 ? i + 1 : N - 1];
        v[i] = (v[i] + (l + r - 2 * h[i]) * .22 - h[i] * .006) * .982;
      }
      for (let i = 0; i < N; i++) h[i] += v[i];
    };

    let quality = Math.min(devicePixelRatio || 1, 1.75);
    const pointer = { x: -999, y: -999, e: 0 };

    let later;
    const layout = () => {
      measure();
      canvas.width = Math.round(W * quality); canvas.height = Math.round(H * quality);
      gl.viewport(0, 0, canvas.width, canvas.height);

      ink(titles[0]);
      clearTimeout(later);
      later = setTimeout(() => ink(titles[1]), 400); // far below: no hurry
    };

    const ink = title => {
      const { lines } = title;
      // Copy the headline into a texture, letter by letter from its real position.
      const last = title === titles[1], small = last ? $$('.contact p, .contact li a') : [];
      const rects = [...lines, ...small].map(l => l.getBoundingClientRect()), pad = 40;
      const size = parseFloat(getComputedStyle(lines[0]).fontSize);
      const x0 = Math.min(...rects.map(r => r.left)) - pad, y0 = rects[0].top - pad;
      const x1 = W, y1 = rects.at(-1).bottom + pad;
      const headEnd = rects[lines.length - 1].bottom + size * .12 - y0;
      const s = Math.min(Math.min(devicePixelRatio || 1, 2), 4096 / (x1 - x0));
      const c = document.createElement('canvas');
      c.width = Math.ceil((x1 - x0) * s); c.height = Math.ceil((y1 - y0) * s);
      const g = c.getContext('2d');
      g.scale(s, s); g.fillStyle = '#fff';
      g.font = `600 ${size}px "Mona Hero"`;
      const range = document.createRange();
      const letters = (l, paint) => {
        const fm = g.measureText('x'), walk = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
        for (let node; node = walk.nextNode();) for (let i = 0; i < node.length; i++) {
          if (!node.data[i].trim()) continue;
          range.setStart(node, i); range.setEnd(node, i + 1);
          const r = range.getBoundingClientRect();
          const base = r.top + (r.height - fm.fontBoundingBoxAscent - fm.fontBoundingBoxDescent) / 2 + fm.fontBoundingBoxAscent;
          paint(node.data[i], r.left - x0, base - y0);
        }
      };
      for (const l of lines) letters(l, (ch, x, y) => g.fillText(ch, x, y));
      // The small text goes in the green channel, a little fat: it stands for the water around the letters.
      g.fillStyle = g.strokeStyle = '#0f0'; g.lineJoin = 'round';
      for (const l of small) {
        const link = l.matches('a') ? l : l.querySelector('a'), css = getComputedStyle(link || l), em = parseFloat(css.fontSize);
        g.font = `${css.fontWeight} ${em}px ${css.fontFamily}`; g.lineWidth = em * .09;
        let base = 0;
        letters(l, (ch, x, y) => { g.fillText(ch, x, y); g.strokeText(ch, x, y); base = y; });
        if (link) { const r = link.getBoundingClientRect(); g.fillRect(r.left - x0, base + em * .27, r.width, 4); } // its underline
      }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, title.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      title.box = [x0, y0 + scrollY, x1 - x0, y1 - y0];
      if (last) wetText = readEdges(c, s, size, headEnd);
    };

    // Where water gathers: the lowest points of every lower edge, as it would run there.
    let wetText = { spots: [] };
    const readEdges = (c, s, size, headEnd) => {
      const map = document.createElement('canvas'), width = map.width = Math.ceil(c.width / s), height = map.height = Math.ceil(c.height / s);
      const g = map.getContext('2d', { willReadFrequently: true });
      g.drawImage(c, 0, 0, width, height);
      const { data } = g.getImageData(0, 0, width, height), spots = [];
      const solid = (x, y) => x >= 0 && y >= 0 && x < width && y < height && data[((y | 0) * width + (x | 0)) * 4 + 3] > 127;
      let open = [];
      const close = ({ pts }) => {
        const big = pts[0][1] < headEnd, gap = big ? size * .34 : 13, taken = [];
        const low = pts.map(([x, y], i) => ({ x, y, i, rank: y + Math.random() * (big ? 2.5 : 1) })).sort((a, b) => b.rank - a.rank);
        for (const { x, y, i } of low) {
          if (taken.some(t => Math.abs(t.x - x) < gap)) continue;
          if (pts.slice(Math.max(0, i - 5), i + 6).some(q => q[1] > y + 1)) continue; // still running downhill
          if (solid(x - 3, y + 2) || solid(x + 3, y + 2)) continue;                    // runs on into a stem
          taken.push({ x: x + .5, y, r: (big ? 1.2 + size * .013 : 1.25) * (.8 + Math.random() * .4), full: Math.random() * .8, at: .8 + Math.random() * .4, shake: 0 });
        }
        for (const t of taken) t.gain = Math.min(1.3, .35 + pts.length / taken.length / (big ? size * .3 : 26)) * (big ? 1 : .4);
        spots.push(...taken);
      };
      for (let x = 0; x < width; x++) {
        const next = [];
        for (let y = 1; y < height; y++) if (solid(x, y - 1) && !solid(x, y)) {
          const k = open.findIndex(o => Math.abs(o.y - y) < 4), run = k < 0 ? { pts: [] } : open.splice(k, 1)[0];
          run.pts.push([x, y]); run.y = y; next.push(run);
        }
        open.forEach(close); open = next;
      }
      open.forEach(close);
      return { spots, solid, gap: Math.max(9, size * .15) };
    };
    const fall = (x, y, r, vy, vx = 0, spray = false) => { if (drops.length < MOST - wetText.spots.length) drops.push({ x, y, r, vy, vx, from: y, spray }); };

    // Under water everything is wet. Above it the film drains fast, then slowly, into drops that swell,
    // stretch, let go, fall, run into the letters below them or land in the sea and ring it.
    const GRAVITY = 1700;
    const drain = (dt, time) => {
      const s = scrollY, line = lineAt(s), [bx, by, , bh] = titles[1].box, near = s > turn && !!wetText.gap;
      if (!near) { wetness.fill(1); drops.length = 0; return; }
      for (let r = 0; r < N; r++) {
        const w = wetness[r];
        wetness[r] = by - s + r / 255 * bh > line ? 1 : Math.max(0, w - (w * w * .5 + w * .03 + .004) * dt);
      }
      for (const e of wetText.spots) {
        const w = wetness[Math.min(255, e.y / bh * 255 | 0)], y = by + e.y;
        e.dry = y - s > line - 5;
        if (e.dry) continue;
        e.shake *= Math.exp(-7 * dt);
        if (w > .03) e.full += e.gain * w * w * 15 * dt;
        else e.full -= e.full * dt * .15;
        if (e.full < e.at) continue;
        const r = e.r * Math.cbrt(e.at);
        fall(bx + e.x, y + r * 2.7, r * (1 - Math.random() * .45 * w), 45, (Math.random() - .5) * 8);
        if (Math.random() < .3) fall(bx + e.x, y + r * 1.4, r * .35, 20); // the neck leaves a smaller one behind
        e.full = .12; e.at = .8 + Math.random() * .4; e.shake = 1; e.t = time;
      }
      for (let i = drops.length; i--;) {
        const d = drops[i], y0 = d.y;
        d.vy += GRAVITY * dt; d.y += d.vy * dt; d.x += d.vx * dt;
        const c = d.x / W * N | 0, sea = line + (out[c] || 0);
        let gone = d.y - s > sea;
        if (gone) {
          if (!d.spray) {
            push(d.x, Math.min(1.1, d.r * d.r * d.vy * .00007), 8);
            if (d.r > 2) for (let k = 0; k < 3; k++) fall(d.x + (Math.random() - .5) * 6, sea + s - 2, .7 + Math.random() * .7, -d.vy * (.12 + Math.random() * .16), (Math.random() - .5) * 110, true);
          }
        } else if (d.y > d.from + 5) for (let y = Math.max(y0, d.from + 5); y < d.y; y += 2) if (wetText.solid(d.x - bx, y - by)) {
          // it lands on a letter and joins the water there
          const row = (y - by) / bh * 255 | 0;
          for (let k = Math.max(0, row); k < Math.min(N, row + 12); k++) wetness[k] = Math.min(1, wetness[k] + .0015 * d.r);
          gone = true; break;
        }
        if (gone) { const end = drops.pop(); if (end !== d) drops[drops.indexOf(d)] = end; }
      }
    };
    const drawDrops = time => {
      let n = 0;
      const s = scrollY, [bx, by] = titles[1].box;
      if (s > turn) for (const e of wetText.spots) {
        if (e.dry !== false || e.full < .06) continue;
        const r = e.r * Math.cbrt(e.full), f = Math.min(1, e.full / e.at);
        const long = .15 + f * .55 + 1.75 * f ** 7 + (e.shake > .02 ? e.shake * .5 * Math.sin((time - e.t) * 34) : 0);
        dropData.set([bx + e.x, by + e.y - s, r, 0, Math.max(.05, long)], n++ * SIZE);
      }
      for (const d of drops) dropData.set([d.x, d.y - s, d.r, Math.abs(d.vy), 0], n++ * SIZE);
      if (!n) return;
      gl.useProgram(dropProg); gl.bindVertexArray(dropArray); gl.enable(gl.BLEND);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, dropData, 0, n * SIZE);
      gl.uniform2f(D.res, W, H); gl.uniform1f(D.scale, canvas.height / H);
      gl.drawArrays(gl.POINTS, 0, n);
      gl.disable(gl.BLEND); gl.useProgram(prog);
    };

    const draw = time => {
      const swell = Math.min(1, W / 900) * .6 + .4;
      for (let i = 0; i < N; i++) {
        const x = i / N * W;
        out[i] = h[i] + swell * (Math.sin(x * .0052 + time * .62) * 5.5 + Math.sin(x * .0127 - time * .9) * 2.6 + Math.sin(x * .031 + time * 1.5) * .8);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, N, 2, 0, gl.RED, gl.FLOAT, out);
      gl.uniform2f(U.uRes, W, H); gl.uniform1f(U.uScale, canvas.height / H);
      const s = scrollY, { tex, box } = titles[s < turn ? 0 : 1];
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1f(U.uTime, time); gl.uniform1f(U.uLine, lineAt(s));
      gl.uniform1f(U.uTop, depthAt(s) / METRES); gl.uniform1f(U.uScroll, s);
      gl.uniform4f(U.uBox, box[0], box[1] - scrollY, box[2], box[3]);
      gl.uniform3f(U.uPointer, pointer.x, pointer.y, pointer.e);
      gl.uniform1f(U.uDrip, s < turn || calm.matches ? 0 : wetText.gap || 0);
      gl.bindVertexArray(plain);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!calm.matches) drawDrops(time);
    };

    let raf = 0, last = 0, clock = 20, slow = 0, seen = scrollY, debt = 0;
    const frame = now => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(50, now - last); last = now; clock += dt / 1000;
      const dy = scrollY - seen; seen = scrollY;
      if (dy) push(W * .5, Math.max(-1.2, Math.min(1.2, dy * .012)), W * .3);
      for (debt += dt; debt > 8; debt -= 8) step();
      pointer.e *= Math.exp(-dt / 420);
      drain(dt / 1000, clock);
      draw(clock);
      // Fall back to fewer pixels when the device cannot hold the frame rate.
      slow = dt > 24 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 45 && quality > 1) { quality = Math.max(1, quality * .8); slow = 0; layout(); }
    };
    const run = () => {
      cancelAnimationFrame(raf);
      if (document.hidden) return;
      if (calm.matches) { drops.length = 0; return draw(20); }
      last = performance.now(); raf = requestAnimationFrame(frame);
    };

    addEventListener('pointermove', e => {
      const dx = e.clientX - pointer.x, dy = e.clientY - pointer.y;
      if (pointer.x > -999) {
        pointer.e = Math.min(1, pointer.e + Math.hypot(dx, dy) * .006);
        const near = Math.exp(-(((e.clientY - lineAt(scrollY)) / 90) ** 2));
        push(e.clientX, Math.max(-2.2, Math.min(2.2, dy * .05 + Math.abs(dx) * .012)) * near, 34);
      }
      pointer.x = e.clientX; pointer.y = e.clientY;
    }, { passive: true });
    addEventListener('scroll', () => { if (calm.matches) draw(20); }, { passive: true });
    let resizing;
    const resized = () => { clearTimeout(resizing); resizing = setTimeout(() => { layout(); draw(calm.matches ? 20 : clock); }, 60); };
    addEventListener('resize', resized);
    let first = true;
    new ResizeObserver(() => { if (first) first = false; else resized(); }).observe(document.body);
    document.addEventListener('visibilitychange', run);
    calm.addEventListener('change', run);
    canvas.addEventListener('webglcontextlost', () => { cancelAnimationFrame(raf); document.documentElement.classList.remove('gl'); });

    document.documentElement.classList.add('gl');
    layout(); draw(clock); run();
  };

  // The page is complete without this, so a failure leaves the CSS version in place.
  Promise.all([compiled, document.fonts.load('600 80px "Mona Hero"')]).then(start);
})();
