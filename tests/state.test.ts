import { describe, expect, it } from 'vitest';
import { DEFAULT_INPUT } from '../src/defaults.ts';
import {
  decodeState,
  defaultState,
  deleteSavedScenario,
  encodeState,
  loadInitialState,
  loadSavedScenarios,
  mergePairForTogether,
  parseScenarioFile,
  persistSavedScenarios,
  saveState,
  SAVES_STORAGE_KEY,
  serializeScenarioFile,
  STORAGE_KEY,
  syncGroupedInput,
  upsertSavedScenario,
  validateState,
} from '../src/ui/state.ts';

describe('state persistence, grouped inputs & saved scenarios', () => {
  it('round-trips full state via base64url', () => {
    const state = defaultState();
    state.inputMode = { adultsTogether: false, kidsTogether: false };
    state.viewMode = 'detailed';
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

  it('syncs grouped per-person inputs including court hours', () => {
    const [a1, a2] = mergePairForTogether(DEFAULT_INPUT[0], DEFAULT_INPUT[1]);
    expect(a1.courtHours).toEqual(DEFAULT_INPUT[0].courtHours);
    expect(a2.courtHours).toEqual(a1.courtHours);
    expect(a2.openPlay).toEqual(a1.openPlay);

    const synced = syncGroupedInput([a1, DEFAULT_INPUT[1], DEFAULT_INPUT[2], DEFAULT_INPUT[3]], {
      adultsTogether: true,
      kidsTogether: true,
    });
    expect(synced[1].openPlay).toEqual(synced[0].openPlay);
    expect(synced[1].courtHours).toEqual(synced[0].courtHours);
    expect(synced[3].openPlay).toEqual(synced[2].openPlay);
    expect(synced[3].courtHours).toEqual(synced[2].courtHours);
  });

  it('migrates legacy Dec-7 state (dailyDiscount + full-court rates) to Dec-29 per-player defaults', () => {
    const s = defaultState();
    const legacy = {
      input: DEFAULT_INPUT, // A1 and A2 differ
      settings: s.settings,
      pricing: {
        rates: {
          daily: { opOut: 5, opIn: 10, crOut: 10, crIn: 20, evOut: 10, evIn: 15 },
          eagle: { opOut: 0, opIn: 5, crOut: 4, crIn: 8, evOut: 3, evIn: 5 },
          golden: { opOut: 0, opIn: 0, crOut: 4, crIn: 4, evOut: 3, evIn: 3 },
          freedom: { opOut: 0, opIn: 0, crOut: 0, crIn: 0, evOut: 0, evIn: 0 },
        },
        individualFee: s.pricing.individualFee,
        coupleFee: s.pricing.coupleFee,
        kidFee: { eagleAddOn: 50, goldenAddOn: 100, freedomAddOn: 100, junior: 300 },
        gopb: { keep: true, familyFee: 80, dailyDiscount: 2, coveredRule: 'allPaidAdults' },
        freedomAllowsGoldenAddOn: true,
      },
    };
    const parsed = validateState(legacy);
    expect(parsed).not.toBeNull();
    expect(parsed!.inputMode.adultsTogether).toBe(false);
    expect(parsed!.inputMode.kidsTogether).toBe(true);
    expect(parsed!.viewMode).toBe('simple');
    expect(parsed!.pricing.rates.daily.crOut).toBe(2.5);
    expect(parsed!.pricing.rates.daily.crIn).toBe(5);
    expect(parsed!.pricing.rates.eagle.opIn).toBe(3);
    expect(parsed!.pricing.rates.eagle.crOut).toBe(1);
    expect(parsed!.pricing.kidFee.freedomAddOn).toBe(150);
    expect(parsed!.pricing.gopb.dailyEventDiscount).toBe(2);
    expect(parsed!.pricing.gopb.dailyCourtDiscount).toBe(0.5);
    expect(parsed!.pricing.earlyBird.enabled).toBe(false);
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

  it('saves, updates, loads, and deletes named scenarios and JSON export files', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    const s1 = defaultState();
    s1.input[0].openPlay = { min: 60, mode: 120, max: 200 };

    let list = upsertSavedScenario([], 'Heavy play', s1);
    expect(list).toHaveLength(1);

    // Overwriting same name (case-insensitive) updates in place
    const s2 = defaultState();
    s2.input[0].openPlay = { min: 20, mode: 50, max: 80 };
    list = upsertSavedScenario(list, 'heavy play', s2);
    expect(list).toHaveLength(1);
    expect(list[0]!.state.input[0].openPlay.mode).toBe(50);

    persistSavedScenarios(list, storage);
    expect(store.has(SAVES_STORAGE_KEY)).toBe(true);
    const reloaded = loadSavedScenarios(storage);
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]!.state.input[0].openPlay.mode).toBe(50);

    list = deleteSavedScenario(reloaded, reloaded[0]!.id);
    expect(list).toHaveLength(0);

    // JSON export/import round-trip
    const fileText = serializeScenarioFile(s1, 'Backup 1');
    const imported = parseScenarioFile(fileText);
    expect(imported).not.toBeNull();
    expect(imported!.name).toBe('Backup 1');
    expect(imported!.state.input[0].openPlay.mode).toBe(120);
    expect(parseScenarioFile('not json')).toBeNull();
  });
});
