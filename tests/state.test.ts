import { describe, expect, it } from 'vitest';
import {
  decodeState,
  defaultState,
  encodeState,
  loadInitialState,
  saveState,
  STORAGE_KEY,
} from '../src/ui/state.ts';

describe('state persistence & sharing', () => {
  it('round-trips full state via base64url', () => {
    const state = defaultState();
    state.input[0].name = 'Matt';
    state.input[0].openPlay = { min: 50, mode: 110, max: 190 };
    state.settings.iterations = 5000;
    state.settings.seed = 42;
    state.pricing.gopb.coveredRule = 'anyPaidAdult';

    const encoded = encodeState(state);
    expect(encoded).not.toMatch(/[+/=]/);
    const decoded = decodeState(encoded);
    expect(decoded).toEqual(state);
  });

  it('falls back silently to defaults on corrupt or invalid state', () => {
    expect(decodeState('!!!not-valid-base64!!!')).toBeNull();
    expect(decodeState(btoa('{"bad":true}'))).toBeNull();

    const fakeStorage = {
      getItem: () => '{not json',
    };
    expect(loadInitialState('#s=broken', fakeStorage)).toEqual(defaultState());
  });

  it('prefers URL hash over localStorage', () => {
    const fromStorage = defaultState();
    fromStorage.settings.seed = 111;

    const fromHash = defaultState();
    fromHash.settings.seed = 999;

    const store = new Map<string, string>();
    saveState(fromStorage, { setItem: (k, v) => store.set(k, v) });
    expect(store.has(STORAGE_KEY)).toBe(true);

    const loaded = loadInitialState(`#s=${encodeState(fromHash)}`, {
      getItem: (k) => store.get(k) ?? null,
    });
    expect(loaded.settings.seed).toBe(999);
  });
});
