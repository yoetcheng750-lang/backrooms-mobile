import { expect, it } from 'vitest';
import { createSessionScope } from './session';

it('aborts listeners before cleanup, releases in reverse order and survives a broken disposer', () => {
  const order: string[] = [];
  const scope = createSessionScope(() => order.push('error'));
  scope.controller.signal.addEventListener('abort', () => order.push('abort'));
  scope.cleanups.push(() => order.push('first'), () => { throw new Error('broken disposer'); }, () => order.push('last'));
  expect(scope.release()).toBe(true);
  expect(scope.release()).toBe(false);
  expect(order).toEqual(['abort', 'last', 'error', 'first']);
  expect(scope.cleanups).toHaveLength(0);
});
