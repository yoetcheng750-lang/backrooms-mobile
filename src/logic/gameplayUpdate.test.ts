import { expect, it } from 'vitest';
import { createDarkGate, chaseDrain, steamHealth, escapeRemaining, tapeTime } from './gameplayUpdate';
import { DIFFICULTIES } from '../config';
import { createEncounter } from './encounter';
import { generate, CELL_SIZE_METERS } from './maze';
import { createNightmare } from './nightmare';
import { steamPhase } from './operations';
it('darkness requires two consecutive seconds, light resets the timer',()=>{
 const gate=createDarkGate(); expect(gate.advance(1.9,true)).toBe(false);expect(gate.advance(.1,false)).toBe(false);expect(gate.advance(1.99,true)).toBe(false);expect(gate.advance(.01,true)).toBe(true);
});
it('chase drain is exactly 1, 3 or 6 points per second',()=>{
 expect(chaseDrain(1,10,'calm',true)).toBeCloseTo(.9);expect(chaseDrain(1,10,'standard',true)).toBeCloseTo(.7);expect(chaseDrain(1,10,'nightmare',true)).toBeCloseTo(.4);expect(chaseDrain(1,10,'nightmare',false)).toBe(1);
});
it('four seconds of actual jet exposure kills regardless of difficulty; no exposure causes no damage',()=>{
  for (const diff of Object.values(DIFFICULTIES)) {
    expect(diff.escapeSeconds).toBe(60);
    expect(diff.steamDamagePerSecond).toBe(.25);
    let health = 1;
    for (let frame = 0; frame < 39; frame++) health = steamHealth(health, .1, diff.steamDamagePerSecond);
    expect(health).toBeGreaterThan(0);
    expect(steamHealth(health, .1, diff.steamDamagePerSecond)).toBe(0);
  }
  expect(steamHealth(.5, 0, .25)).toBe(.5);
  expect(steamHealth(1, 4, .125)).toBeCloseTo(.5);
});
it('ordinary and emergency jets both have four seconds of active spray',()=>{
 for(const emergency of [false,true]){let seconds=0;const cycle=emergency?9:11;for(let n=0;n<cycle*100;n++)if(steamPhase((n+.5)/100,0,emergency)==='jet')seconds+=.01;expect(seconds).toBeCloseTo(4);}
});
it('escape countdown is lethal at zero and cannot go negative',()=>{expect(escapeRemaining(60,59)).toBe(1);expect(escapeRemaining(1,1)).toBe(0);expect(escapeRemaining(0,2)).toBe(0);});
it('bacteria birth is blocked in light without discarding an existing entity',()=>{
 const grid=generate(123,32,'service'); const p={x:(grid.spawn.x+.5)*CELL_SIZE_METERS,z:(grid.spawn.y+.5)*CELL_SIZE_METERS};const encounter=createEncounter(grid,1,undefined,()=>0,'bacteria',{graceSeconds:0,spawnProtectionSeconds:0});
 expect(encounter.advance(100,p,undefined,undefined,false)).toBeUndefined();const active=encounter.advance(.1,p,undefined,undefined,true);expect(active).toBeDefined();expect(encounter.advance(1,p,undefined,undefined,false)).toBe(active);
});
it('nightmare can spawn in a short corridor after two dark seconds despite looking toward a wall',()=>{
 const grid={w:5,h:5,cells:new Uint8Array(25),spawn:{x:2,y:2},exits:[]};for(let x=1;x<4;x++)grid.cells[2*5+x]=1;
 const p={x:7.5,z:7.5,yaw:Math.PI/2,pitch:0,eyeY:1.62}; const n=createNightmare(grid,0,false,()=>0);expect(n.advance(1.99,p,true,true,()=>false).presence).toBeUndefined();expect(n.advance(.01,p,true,true,()=>false).presence).toBeDefined();
});
it('colour tape timestamp starts in 1998 and advances correctly across midnight',()=>{expect(tapeTime(0)).toBe('11/06/1998  03:17:00');expect(tapeTime(61)).toBe('11/06/1998  03:18:01');expect(tapeTime(86400)).toBe('11/07/1998  03:17:00');});

import { steamExposureSeconds } from './operations';
it('a full four-second jet kills even when frame steps straddle both boundaries',()=>{
 const source={x:2.7,z:1.5,wall:{gx:0,gy:0,dx:1,dz:0}} as const;
 const pos={x:1.5,z:1.5}; let hp=1;
 for(let t=0;t<11;t+=.073) hp=steamHealth(hp,steamExposureSeconds(source,pos,pos,t,t+.073,0,false),.25);
 expect(hp).toBe(0);
});

it('counts only the open portion of a frame when a cutoff moves during an active jet', () => {
  const source = { x: 2.68, z: 1.5, wall: { gx: 0, gy: 0, dx: 1, dz: 0 } };
  const player = { x: 1.5, z: 1.5 };
  expect(steamExposureSeconds(source, player, player, 7, 7.1, 0, false, 7.06)).toBeCloseTo(.04);
  expect(steamExposureSeconds(source, player, player, 7, 7.1, 0, false, 7, 7.03)).toBeCloseTo(.03);
  expect(steamExposureSeconds(source, player, player, 7, 7.1, 0, false, 7.2)).toBe(0);
});
