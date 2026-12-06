import { World, Body, Joint } from '../src/physics.js';
import { v3 } from '../src/math.js';
const w = new World();
const box = w.addBody(new Body({ name:'box', mass: 2, shape:{type:'box', he:v3(0.1,0.05,0.2)}, pos:v3(0,1,0)}));
const cap = w.addBody(new Body({ name:'cap', mass: 3, shape:{type:'capsule', r:0.05, hl:0.2, axis:v3(1,0,0)}, pos:v3(1,0.5,0), group:1}));
// pendulum chain of 4 capsules hanging from a static-ish heavy anchor
const anchor = w.addBody(new Body({ name:'anchor', mass:0, shape:{type:'capsule', r:0.02,hl:0,axis:v3(0,1,0)}, pos:v3(3,2,0), group:2}));
anchor.noGround = true;
let prev = anchor;
for (let i=0;i<4;i++){ const b = w.addBody(new Body({name:'link'+i, mass:1, shape:{type:'capsule', r:0.04, hl:0.1, axis:v3(0,1,0)}, pos:v3(3+0.15*(i+1)*0, 2-0.15-0.3*i, 0.0), group:2}));
  b.vel = v3(2,0,0);
  w.addJoint(new Joint(prev, b, v3(3, 2-0.3*i, 0), {}));
  prev = b; }
const h = 1/240;
for (let s=0;s<240*3;s++){ w.step(h); }
console.log('box', box.pos, 'cap', cap.pos);
console.log('chain errs', w.joints.map(j=>j.err.toFixed(4)).join(' '), 'tip', prev.pos);
