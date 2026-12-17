// The living background. Drawn small and stretched, so it stays light on the machine.
const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const FRAG = `precision mediump float;uniform vec2 r;uniform float t;uniform int k;uniform vec3 a,b,c,g;uniform float l;uniform vec2 m;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float f(vec2 p){float v=0.,w=.5;for(int i=0;i<4;i++){v+=w*n(p);p=p*2.03+vec2(1.7,9.2);w*=.5;}return v;}
void main(){vec2 u=gl_FragCoord.xy/r,q=vec2(u.x*r.x/r.y,u.y);vec3 o=g;float s=l>.5?.55:1.;q+=m*.03;
if(k==0){float w=f(q*1.4+vec2(t*.03,t*.015));for(int i=0;i<3;i++){float z=float(i);float y=.3+z*.24+.26*(f(vec2(q.x*1.1+z*4.+t*.035,t*.04+z))-.5)+.1*w;float d=u.y-y;float v=exp(-d*d*(d>0.?16.:130.))*(.35+.9*f(vec2(q.x*5.+z*7.,t*.09+z)));o=mix(o,i==0?a:i==1?b:c,v*.5*s);}}
else if(k==1){o=mix(o,b,.22*s*f(q*1.2+t*.02)*(1.-u.y));for(int i=0;i<26;i++){float z=float(i);vec2 e=vec2(h(vec2(z,1.3)),h(vec2(z,7.7)));e+=.07*vec2(sin(t*(.14+e.y*.2)+z),cos(t*(.11+e.x*.2)+z*2.));e.x*=r.x/r.y;float d=length(q-e);float bl=.35+.65*pow(.5+.5*sin(t*(.5+h(vec2(z,3.)))+z*5.),2.);vec3 x=h(vec2(z,9.))>.5?a:c;o=mix(o,x,clamp((.0011/(d*d+.0005)*.4+.1*exp(-d*9.))*bl*s,0.,.9));}}
else if(k==2){for(int i=0;i<5;i++){float z=float(i);float y=.12+z*.13+.05*sin(q.x*(2.2+z*.5)+t*(.22+z*.05)+z*1.8)+.035*sin(q.x*5.1-t*.17+z*3.);float d=y-u.y;vec3 x=mix(b,a,z/4.);o=mix(o,x,(d>0.?.11*exp(-d*3.):0.)*s+.5*exp(-abs(d)*170.)*s*(.4+.6*n(vec2(q.x*2.+t*.2,z))));}}
else{o=mix(o,b,.2*s*(1.-length(u-vec2(.1,.95))));o=mix(o,a,.16*s*max(0.,1.-length(u-vec2(.95,.05))));}
o+=(h(gl_FragCoord.xy+fract(t))-.5)*.014;gl_FragColor=vec4(o,1.);}`;

export function startSky(canvas) {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' }); if (!gl) return canvas.remove();
  const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram(); gl.attachShader(p, make(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return canvas.remove(); gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(p, 0, 'p'); gl.vertexAttribPointer(gl.getAttribLocation(p, 'p'), 2, gl.FLOAT, false, 0, 0);
  const U = Object.fromEntries(['r', 't', 'k', 'a', 'b', 'c', 'g', 'l', 'm'].map((n) => [n, gl.getUniformLocation(p, n)])), calm = matchMedia('(prefers-reduced-motion: reduce)');
  let still = false, raf = 0, last = 0, time = 40 + Math.random() * 200, mx = 0, my = 0, tx = 0, ty = 0;
  const rgb = (v) => { const h = v.trim().replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); };
  const draw = () => { mx += (tx - mx) * 0.04; my += (ty - my) * 0.04; gl.uniform1f(U.t, time); gl.uniform2f(U.m, mx, my); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  const frame = (now) => { raf = requestAnimationFrame(frame); if (now - last < 32) return; time += Math.min(0.1, (now - last) / 1000); last = now; draw(); };
  function setup() {
    const cs = getComputedStyle(document.documentElement), d = document.documentElement.dataset, k = { aurora: 0, fireflies: 1, waves: 2, calm: 3 }[d.backdrop] ?? 0, scale = k === 0 || k === 3 ? 0.35 : 0.7;
    canvas.width = Math.max(2, innerWidth * scale); canvas.height = Math.max(2, innerHeight * scale); gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform2f(U.r, canvas.width, canvas.height); gl.uniform1i(U.k, k); gl.uniform1f(U.l, d.theme === 'light' ? 1 : 0);
    for (const [u, v] of [['a', '--sky-a'], ['b', '--sky-b'], ['c', '--sky-c'], ['g', '--ground']]) gl.uniform3fv(U[u], rgb(cs.getPropertyValue(v)));
    still = d.motion === 'off' || calm.matches || k === 3 || d.backdrop === 'plain'; cancelAnimationFrame(raf); draw(); if (!still && !document.hidden) raf = requestAnimationFrame(frame);
  }
  addEventListener('look', setup); addEventListener('resize', setup); document.addEventListener('visibilitychange', setup); calm.addEventListener('change', setup);
  addEventListener('pointermove', (e) => { tx = e.clientX / innerWidth - 0.5; ty = 0.5 - e.clientY / innerHeight; }, { passive: true }); setup();
}
