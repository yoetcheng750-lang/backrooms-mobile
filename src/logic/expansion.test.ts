import { expect, it } from 'vitest';
import { addItem, canDiscard, createInventory, cycleSlot, discardSelected, hotbarPageStart, selectSlot } from './inventory';
import { createRadioClock, createPortalTransit, RADIO_INTERVAL_SECONDS } from './exploration';

it('ten inventory slots and two visible five-slot pages with safe wraparound', () => {
  const bag = createInventory();
  expect(bag.slots).toHaveLength(10);
  expect(addItem(bag, 'battery', 40)).toBe(40);
  expect(addItem(bag, 'almond_water', 1)).toBe(0);
  selectSlot(bag, 2); expect(hotbarPageStart(bag)).toBe(0);
  cycleSlot(bag, 5); expect(bag.selected).toBe(7); expect(hotbarPageStart(bag)).toBe(5);
  expect(discardSelected(bag)).toEqual({id:'battery',count:4});
  expect(bag.slots[7]).toBeNull(); expect(addItem(bag,'almond_water',3)).toBe(3);
  cycleSlot(bag,-5); expect(bag.selected).toBe(2);
});
it('protected progression items cannot be discarded while consumables can', () => {
  const bag = createInventory();
  for (const id of ['power_cell','wrench','archive','key','keycard'] as const) {
    expect(canDiscard(id)).toBe(false); addItem(bag,id);
  }
  for(let i=0;i<5;i++) { selectSlot(bag,i); expect(discardSelected(bag)).toBeNull(); }
  addItem(bag,'chocolate',2); selectSlot(bag,5);
  expect(discardSelected(bag)).toEqual({id:'chocolate',count:2});
  expect(discardSelected(bag)).toBeNull();
});
it('radio delivers at five-minute intervals, never stacks or bypasses the cooldown', () => {
  const clock=createRadioClock();
  expect(clock.remaining).toBe(RADIO_INTERVAL_SECONDS);
  expect(clock.advance(299,true)).toBe(false); expect(clock.advance(1,true)).toBe(true);
  expect(clock.advance(299,false)).toBe(false); expect(clock.advance(1,false)).toBe(false);
  expect(clock.advance(900,false)).toBe(false); expect(clock.remaining).toBe(0);
  expect(clock.advance(.02,true)).toBe(true); expect(clock.advance(.02,true)).toBe(false);
});
it('radio cooldown migrates older saves and resumes persisted time safely', () => {
  expect(createRadioClock().remaining).toBe(300);
  expect(createRadioClock(NaN).remaining).toBe(300);
  expect(createRadioClock(350).remaining).toBe(300);
  const clock=createRadioClock(42); expect(clock.advance(41,true)).toBe(false);
  expect(clock.advance(1,true)).toBe(true);
  expect(clock.advance(-10,true)).toBe(false); expect(clock.remaining).toBe(300);
});

it('portal transition commits once after rendering time, ignores repeated activation and invalid dt', () => {
  const transit = createPortalTransit(); let moved = 0;
  expect(transit.start(() => moved++)).toBe(true);
  expect(transit.start(() => moved += 100)).toBe(false);
  transit.advance(.2); transit.advance(NaN); transit.advance(-1);
  expect(transit.active).toBe(true); expect(moved).toBe(0);
  transit.advance(.15); expect(moved).toBe(1); expect(transit.active).toBe(false);
  transit.advance(1); expect(moved).toBe(1);
});
it('session cancellation prevents delayed teleport and allows a fresh transit', () => {
  const transit = createPortalTransit(); let moved = 0;
  transit.start(() => moved++); transit.cancel(); transit.advance(1);
  expect(moved).toBe(0); expect(transit.active).toBe(false);
  expect(transit.start(() => moved++)).toBe(true); transit.advance(.35); expect(moved).toBe(1);
});
it('legacy flashlight inventory record cannot be removed independently of equipped torch', () => {
  const bag = createInventory(); addItem(bag, 'flashlight');
  expect(canDiscard('flashlight')).toBe(false);
  expect(discardSelected(bag)).toBeNull();
  expect(bag.slots[0]).toEqual({ id: 'flashlight', count: 1 });
});
