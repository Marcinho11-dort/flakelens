// A deliberately unreliable suite used to check flakelens against real Vitest output.
import { describe, expect, test } from 'vitest';

describe('cart', () => {
  test('adds two items', () => {
    expect(1 + 1).toBe(2);
  });

  // Fails about 40% of the time, like a test that races a timer or a network call.
  test('applies discount before timeout', () => {
    expect(Math.random()).toBeGreaterThan(0.4);
  });

  test('rounds totals to cents', () => {
    expect(Math.round(10.005 * 100) / 100).toBe(10.01);
  });
});
