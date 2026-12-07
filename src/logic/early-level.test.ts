import { expect, it } from 'vitest';
import { addExploration, createSmilerClock, preferredPocket, smilerSpawn } from './exploration';
import { createHideEscape } from './hiding';
import { generate, CELL_SIZE_METERS, isWalkable } from './maze';
import { createLevel } from './level';
import { openLevels } from './levels';
import { countWalls } from './hearing';

it('random jump scare checks every 300 seconds at 50 percent without forced rolls', () => {
  const clock = createSmilerClock(()=>.49);
  expect(clock.advance(299,true,()=>true)).toBe(false);
  expect(clock.advance(1,true,()=>true)).toBe(true);
  expect(clock.snapshot.remaining).toBe(300);
  const miss=createSmilerClock(()=>.5);
  for(let i=0;i<10;i++) expect(miss.advance(300,true,()=>true)).toBe(false);
});
it('successful scare roll waits for safe presentation and loaded art, survives save', () => {
  const clock=createSmilerClock(()=>0);
  expect(clock.advance(300,false,()=>true)).toBe(false);
  expect(clock.snapshot.pending).toBe(true);
  const restored=createSmilerClock(()=>.99,clock.snapshot);
  expect(restored.advance(1,true,()=>false)).toBe(false);
  expect(restored.advance(.1,true,()=>true)).toBe(false);
  expect(restored.advance(.2,true,()=>true)).toBe(true);
  expect(restored.snapshot.pending).toBe(false);
});
it('hiding without a chase produces no escape; only captured pursuers release after ten seconds', () => {
  const escape=createHideEscape<string>(); escape.begin([]);
  expect(escape.advance(20,true)).toEqual([]);
  escape.begin(['bacteria']); expect(escape.has('hound')).toBe(false);
  expect(escape.advance(5,false)).toEqual([]); expect(escape.advance(9,true)).toEqual([]);
  expect(escape.advance(1,true)).toEqual(['bacteria']); expect(escape.advance(20,true)).toEqual([]);
  escape.begin(['hound']); escape.clear(); expect(escape.advance(20,true)).toEqual([]);
});
it('early maps have at most one optional entrance, mounted on a solid wall; L2 remains two pockets', () => {
  const types=new Set<string>();
  for(const map of openLevels()) for(let seed=0;seed<32;seed++) {
    const grid=generate(seed,map.size,map.style), level=createLevel(grid,grid.spawn.x,grid.spawn.y,map,seed);
    const result=addExploration(grid,level,seed);
    if(map.id==='level-2') {expect(result.pockets).toHaveLength(2);continue;}
    expect(result.pockets).toHaveLength(1); types.add(result.pockets[0]!.id);
    for(const prop of result.level.props.filter(p=>p.feature==='portal'||p.feature==='portal-red')) {
      const w=prop.wall!; expect(w).toBeDefined();
      expect(isWalkable(result.grid,w.gx,w.gy)).toBe(true);
      expect(isWalkable(result.grid,w.gx+w.dx,w.gy+w.dz)).toBe(false);
      expect(Math.floor(prop.x/CELL_SIZE_METERS)).toBe(w.gx);
      expect(Math.floor(prop.z/CELL_SIZE_METERS)).toBe(w.gy);
    }
    const reloaded=addExploration(grid,level,seed,result.pockets[0]!.id);
    expect(reloaded.pockets).toEqual(result.pockets);
    expect(reloaded.level.props).toEqual(result.level.props);
    const oldPos={x:4.5*CELL_SIZE_METERS,z:(grid.h+13.5)*CELL_SIZE_METERS};
    expect(preferredPocket(grid,oldPos)).toBe('sublevel');
    expect(addExploration(grid,level,seed,preferredPocket(grid,oldPos)).pockets[0]?.id).toBe('sublevel');
  }
  expect(types.size).toBe(2);
},30000);
it('smiler positions are visible walkable points and never overlap the observer',()=>{
  const grid=generate(123,32,'lobby');
  const p={x:(grid.spawn.x+.5)*CELL_SIZE_METERS,z:(grid.spawn.y+.5)*CELL_SIZE_METERS};
  let found=0;
  for(let i=0;i<8;i++) {
    const point=smilerSpawn(grid,p,i*Math.PI/4,[],()=>0,true); if(!point)continue;
    found++; expect(countWalls(grid,p.x,p.z,point.x,point.z)).toBe(0);
    expect(isWalkable(grid,Math.floor(point.x/CELL_SIZE_METERS),Math.floor(point.z/CELL_SIZE_METERS))).toBe(true);
    expect(Math.hypot(point.x-p.x,point.z-p.z)).toBeGreaterThanOrEqual(2.2);
  }
  expect(found).toBeGreaterThan(0);
});
