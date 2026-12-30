import { cloneInput, cloneSettings, DEFAULT_INPUT, DEFAULT_SETTINGS } from '../defaults.ts';
import type { Range } from '../pert.ts';
import {
  clonePricing,
  DEFAULT_PRICING,
  TIERS,
  type PricingConfig,
  type UsageRates,
} from '../pricing.ts';
import type { HouseholdInput, PersonInput, SimSettings } from '../simulate.ts';

export const STORAGE_KEY = 'kbpp-analysis:v1';
export const SAVES_STORAGE_KEY = 'kbpp-analysis:saves:v1';

export interface InputMode {
  adultsTogether: boolean;
  kidsTogether: boolean;
}

export type ViewMode = 'simple' | 'household' | 'detailed';

export interface AppState {
  input: HouseholdInput;
  settings: SimSettings;
  pricing: PricingConfig;
  inputMode: InputMode;
  viewMode: ViewMode;
}

export interface SavedScenario {
  id: string;
  name: string;
  savedAt: string; // ISO timestamp
  state: AppState;
}

function rangesEqual(a: Range, b: Range): boolean {
  return a.min === b.min && a.mode === b.mode && a.max === b.max;
}

function cloneRange(r: Range): Range {
  return { min: r.min, mode: r.mode, max: r.max };
}

/**
 * Normalizes a HouseholdInput so that when adultsTogether or kidsTogether is true,
 * the second person mirrors the first person's per-person rates (openPlay, events,
 * courtHours, indoorPct).
 */
export function syncGroupedInput(input: HouseholdInput, mode: InputMode): HouseholdInput {
  const next = cloneInput(input);
  if (mode.adultsTogether) {
    next[1].openPlay = cloneRange(next[0].openPlay);
    next[1].events = cloneRange(next[0].events);
    next[1].courtHours = cloneRange(next[0].courtHours);
    next[1].indoorPct = cloneRange(next[0].indoorPct);
  }
  if (mode.kidsTogether) {
    next[3].openPlay = cloneRange(next[2].openPlay);
    next[3].events = cloneRange(next[2].events);
    next[3].courtHours = cloneRange(next[2].courtHours);
    next[3].indoorPct = cloneRange(next[2].indoorPct);
  }
  return next;
}

/**
 * Mirrors person 1's per-person ranges onto person 2 when switching Separate -> Together.
 */
export function mergePairForTogether(
  first: PersonInput,
  second: PersonInput,
): [PersonInput, PersonInput] {
  const mergedFirst: PersonInput = {
    name: first.name,
    openPlay: cloneRange(first.openPlay),
    events: cloneRange(first.events),
    courtHours: cloneRange(first.courtHours),
    indoorPct: cloneRange(first.indoorPct),
  };
  const mergedSecond: PersonInput = {
    name: second.name,
    openPlay: cloneRange(first.openPlay),
    events: cloneRange(first.events),
    courtHours: cloneRange(first.courtHours),
    indoorPct: cloneRange(first.indoorPct),
  };
  return [mergedFirst, mergedSecond];
}

export function defaultState(): AppState {
  const baseInput = cloneInput(DEFAULT_INPUT);
  const [a1, a2] = mergePairForTogether(baseInput[0], baseInput[1]);
  const [k1, k2] = mergePairForTogether(baseInput[2], baseInput[3]);
  return {
    input: [a1, a2, k1, k2],
    settings: cloneSettings(DEFAULT_SETTINGS),
    pricing: clonePricing(DEFAULT_PRICING),
    inputMode: {
      adultsTogether: true,
      kidsTogether: true,
    },
    viewMode: 'simple',
  };
}

export function cloneAppState(state: AppState): AppState {
  return {
    input: cloneInput(state.input),
    settings: cloneSettings(state.settings),
    pricing: clonePricing(state.pricing),
    inputMode: { ...state.inputMode },
    viewMode: state.viewMode,
  };
}

function isFiniteNonNeg(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function parseRange(raw: unknown, maxCap?: number): Range | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isFiniteNonNeg(r.min) || !isFiniteNonNeg(r.mode) || !isFiniteNonNeg(r.max)) {
    return null;
  }
  if (r.min > r.mode || r.mode > r.max) return null;
  if (maxCap !== undefined && r.max > maxCap) return null;
  return { min: r.min, mode: r.mode, max: r.max };
}

function parsePerson(raw: unknown, fallbackName: string): PersonInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const name = typeof p.name === 'string' && p.name.trim().length > 0 ? p.name.trim() : fallbackName;
  const openPlay = parseRange(p.openPlay);
  const events = parseRange(p.events);
  const courtHours = parseRange(p.courtHours);
  const indoorPct = parseRange(p.indoorPct, 100);
  if (!openPlay || !events || !courtHours || !indoorPct) return null;
  return { name, openPlay, events, courtHours, indoorPct };
}

function parseRates(raw: unknown): UsageRates | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (
    !isFiniteNonNeg(r.opOut) ||
    !isFiniteNonNeg(r.opIn) ||
    !isFiniteNonNeg(r.crOut) ||
    !isFiniteNonNeg(r.crIn) ||
    !isFiniteNonNeg(r.evOut) ||
    !isFiniteNonNeg(r.evIn)
  ) {
    return null;
  }
  return {
    opOut: r.opOut,
    opIn: r.opIn,
    crOut: r.crOut,
    crIn: r.crIn,
    evOut: r.evOut,
    evIn: r.evIn,
  };
}

function parsePricing(raw: unknown): PricingConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (!c.rates || typeof c.rates !== 'object') return null;
  const ratesObj = c.rates as Record<string, unknown>;
  const parsedRates: Partial<Record<(typeof TIERS)[number], UsageRates>> = {};
  for (const t of TIERS) {
    const pr = parseRates(ratesObj[t]);
    if (!pr) return null;
    parsedRates[t] = pr;
  }

  if (!c.individualFee || typeof c.individualFee !== 'object') return null;
  const ind = c.individualFee as Record<string, unknown>;
  if (
    !isFiniteNonNeg(ind.daily) ||
    !isFiniteNonNeg(ind.eagle) ||
    !isFiniteNonNeg(ind.golden) ||
    !isFiniteNonNeg(ind.freedom)
  ) {
    return null;
  }

  if (!c.coupleFee || typeof c.coupleFee !== 'object') return null;
  const cpl = c.coupleFee as Record<string, unknown>;
  if (!isFiniteNonNeg(cpl.eagle) || !isFiniteNonNeg(cpl.golden) || !isFiniteNonNeg(cpl.freedom)) {
    return null;
  }

  if (!c.kidFee || typeof c.kidFee !== 'object') return null;
  const kid = c.kidFee as Record<string, unknown>;
  if (
    !isFiniteNonNeg(kid.eagleAddOn) ||
    !isFiniteNonNeg(kid.goldenAddOn) ||
    !isFiniteNonNeg(kid.junior)
  ) {
    return null;
  }
  const freedomAddOnFee =
    kid.freedomAddOn === undefined
      ? DEFAULT_PRICING.kidFee.freedomAddOn
      : isFiniteNonNeg(kid.freedomAddOn)
        ? kid.freedomAddOn
        : null;
  if (freedomAddOnFee === null) return null;

  if (!c.gopb || typeof c.gopb !== 'object') return null;
  const gopb = c.gopb as Record<string, unknown>;
  if (
    typeof gopb.keep !== 'boolean' ||
    !isFiniteNonNeg(gopb.familyFee) ||
    (gopb.coveredRule !== 'allPaidAdults' && gopb.coveredRule !== 'anyPaidAdult')
  ) {
    return null;
  }

  // Support both current (dailyEventDiscount + dailyCourtDiscount) and legacy (dailyDiscount) formats.
  const isLegacyGopb = gopb.dailyEventDiscount === undefined && gopb.dailyCourtDiscount === undefined;
  let dailyEventDiscount: number;
  let dailyCourtDiscount: number;
  if (isLegacyGopb) {
    if (!isFiniteNonNeg(gopb.dailyDiscount)) return null;
    dailyEventDiscount = gopb.dailyDiscount;
    dailyCourtDiscount = DEFAULT_PRICING.gopb.dailyCourtDiscount;
  } else {
    if (!isFiniteNonNeg(gopb.dailyEventDiscount) || !isFiniteNonNeg(gopb.dailyCourtDiscount)) {
      return null;
    }
    dailyEventDiscount = gopb.dailyEventDiscount;
    dailyCourtDiscount = gopb.dailyCourtDiscount;
  }

  // Parse Early Bird config (optional in legacy states).
  let earlyBird = clonePricing(DEFAULT_PRICING).earlyBird;
  if (c.earlyBird !== undefined) {
    if (!c.earlyBird || typeof c.earlyBird !== 'object') return null;
    const eb = c.earlyBird as Record<string, unknown>;
    if (
      typeof eb.enabled !== 'boolean' ||
      !isFiniteNonNeg(eb.bonusMonths) ||
      !eb.freeEvents ||
      typeof eb.freeEvents !== 'object'
    ) {
      return null;
    }
    const fe = eb.freeEvents as Record<string, unknown>;
    if (
      !isFiniteNonNeg(fe.eagleInd) ||
      !isFiniteNonNeg(fe.eagleCouple) ||
      !isFiniteNonNeg(fe.goldenInd) ||
      !isFiniteNonNeg(fe.goldenCouple)
    ) {
      return null;
    }
    earlyBird = {
      enabled: eb.enabled,
      bonusMonths: eb.bonusMonths,
      freeEvents: {
        eagleInd: fe.eagleInd,
        eagleCouple: fe.eagleCouple,
        goldenInd: fe.goldenInd,
        goldenCouple: fe.goldenCouple,
      },
    };
  }

  if (typeof c.freedomAllowsGoldenAddOn !== 'boolean') return null;
  const freedomAllowsFreedomAddOn =
    c.freedomAllowsFreedomAddOn === undefined
      ? DEFAULT_PRICING.freedomAllowsFreedomAddOn
      : typeof c.freedomAllowsFreedomAddOn === 'boolean'
        ? c.freedomAllowsFreedomAddOn
        : null;
  if (freedomAllowsFreedomAddOn === null) return null;

  const finalRates = parsedRates as Record<(typeof TIERS)[number], UsageRates>;
  let finalFreedomAddOn = freedomAddOnFee;

  // Migrate unmodified Dec-7 full-court defaults cleanly to Dec-29 per-player defaults.
  if (
    isLegacyGopb &&
    finalRates.daily.crOut === 10 &&
    finalRates.daily.crIn === 20 &&
    finalRates.eagle.crOut === 4 &&
    finalRates.eagle.crIn === 8 &&
    finalRates.golden.crOut === 4 &&
    finalRates.golden.crIn === 4
  ) {
    finalRates.daily.crOut = DEFAULT_PRICING.rates.daily.crOut;
    finalRates.daily.crIn = DEFAULT_PRICING.rates.daily.crIn;
    finalRates.eagle.crOut = DEFAULT_PRICING.rates.eagle.crOut;
    finalRates.eagle.crIn = DEFAULT_PRICING.rates.eagle.crIn;
    finalRates.golden.crOut = DEFAULT_PRICING.rates.golden.crOut;
    finalRates.golden.crIn = DEFAULT_PRICING.rates.golden.crIn;
    if (finalRates.eagle.opIn === 5) {
      finalRates.eagle.opIn = DEFAULT_PRICING.rates.eagle.opIn;
    }
    if (finalFreedomAddOn === 100) {
      finalFreedomAddOn = DEFAULT_PRICING.kidFee.freedomAddOn;
    }
  }

  return {
    rates: finalRates,
    individualFee: {
      daily: ind.daily,
      eagle: ind.eagle,
      golden: ind.golden,
      freedom: ind.freedom,
    },
    coupleFee: {
      eagle: cpl.eagle,
      golden: cpl.golden,
      freedom: cpl.freedom,
    },
    kidFee: {
      eagleAddOn: kid.eagleAddOn,
      goldenAddOn: kid.goldenAddOn,
      freedomAddOn: finalFreedomAddOn,
      junior: kid.junior,
    },
    gopb: {
      keep: gopb.keep,
      familyFee: gopb.familyFee,
      dailyEventDiscount,
      dailyCourtDiscount,
      coveredRule: gopb.coveredRule,
    },
    earlyBird,
    freedomAllowsGoldenAddOn: c.freedomAllowsGoldenAddOn,
    freedomAllowsFreedomAddOn,
  };
}

function parseSettings(raw: unknown): SimSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const iterations =
    s.iterations === 1000 || s.iterations === 5000 || s.iterations === 10000
      ? s.iterations
      : null;
  if (iterations === null) return null;
  if (typeof s.seed !== 'number' || !Number.isFinite(s.seed)) return null;
  if (
    typeof s.rhoAdults !== 'number' ||
    !Number.isFinite(s.rhoAdults) ||
    s.rhoAdults < 0 ||
    s.rhoAdults > 1 ||
    typeof s.rhoKids !== 'number' ||
    !Number.isFinite(s.rhoKids) ||
    s.rhoKids < 0 ||
    s.rhoKids > 1 ||
    typeof s.rhoAdultKid !== 'number' ||
    !Number.isFinite(s.rhoAdultKid) ||
    s.rhoAdultKid < 0 ||
    s.rhoAdultKid > 1
  ) {
    return null;
  }
  if (typeof s.kidsOnlyWithParent !== 'boolean') return null;
  return {
    iterations,
    seed: Math.trunc(s.seed),
    rhoAdults: s.rhoAdults,
    rhoKids: s.rhoKids,
    rhoAdultKid: s.rhoAdultKid,
    kidsOnlyWithParent: s.kidsOnlyWithParent,
  };
}

function inferTogether(a: PersonInput, b: PersonInput): boolean {
  return (
    rangesEqual(a.openPlay, b.openPlay) &&
    rangesEqual(a.events, b.events) &&
    rangesEqual(a.courtHours, b.courtHours) &&
    rangesEqual(a.indoorPct, b.indoorPct)
  );
}

export function validateState(raw: unknown): AppState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.input) || obj.input.length !== 4) return null;

  const names = ['Adult 1', 'Adult 2', 'Kid 1', 'Kid 2'] as const;
  const p0 = parsePerson(obj.input[0], names[0]);
  const p1 = parsePerson(obj.input[1], names[1]);
  const p2 = parsePerson(obj.input[2], names[2]);
  const p3 = parsePerson(obj.input[3], names[3]);
  if (!p0 || !p1 || !p2 || !p3) return null;

  const settings = parseSettings(obj.settings);
  const pricing = parsePricing(obj.pricing);
  if (!settings || !pricing) return null;

  // Backwards-compatible parsing for inputMode and viewMode (legacy v1 states lack these).
  let inputMode: InputMode;
  if (obj.inputMode && typeof obj.inputMode === 'object') {
    const im = obj.inputMode as Record<string, unknown>;
    if (typeof im.adultsTogether !== 'boolean' || typeof im.kidsTogether !== 'boolean') {
      return null;
    }
    inputMode = { adultsTogether: im.adultsTogether, kidsTogether: im.kidsTogether };
  } else {
    inputMode = {
      adultsTogether: inferTogether(p0, p1),
      kidsTogether: inferTogether(p2, p3),
    };
  }

  let viewMode: ViewMode = 'simple';
  if (obj.viewMode !== undefined) {
    if (obj.viewMode !== 'simple' && obj.viewMode !== 'household' && obj.viewMode !== 'detailed') {
      return null;
    }
    viewMode = obj.viewMode;
  }

  const input = syncGroupedInput([p0, p1, p2, p3], inputMode);

  return {
    input,
    settings,
    pricing,
    inputMode,
    viewMode,
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const b64 = b64url.replaceAll('-', '+').replaceAll('_', '/');
  const padLen = (4 - (b64.length % 4)) % 4;
  const padded = b64 + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeState(state: AppState): string {
  const json = JSON.stringify(state);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64Url(bytes);
}

export function decodeState(encoded: string): AppState | null {
  try {
    const bytes = base64UrlToBytes(encoded);
    const json = new TextDecoder().decode(bytes);
    const parsed: unknown = JSON.parse(json);
    return validateState(parsed);
  } catch {
    return null;
  }
}

export function extractHashState(hash: string): AppState | null {
  const trimmed = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(trimmed);
  const s = params.get('s');
  if (!s) return null;
  return decodeState(s);
}

export function loadInitialState(
  hash: string,
  storage?: Pick<Storage, 'getItem'>,
): AppState {
  const fromHash = extractHashState(hash);
  if (fromHash) return fromHash;

  if (storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = validateState(JSON.parse(raw));
        if (parsed) return parsed;
      }
    } catch {
      // Ignore corrupt localStorage and fall back to defaults.
    }
  }

  return defaultState();
}

export function saveState(state: AppState, storage?: Pick<Storage, 'setItem'>): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota/storage errors.
  }
}

/** Named saved scenarios in localStorage. */
export function loadSavedScenarios(storage?: Pick<Storage, 'getItem'>): SavedScenario[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(SAVES_STORAGE_KEY);
    if (!raw) return [];
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const out: SavedScenario[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== 'string' || typeof obj.name !== 'string' || typeof obj.savedAt !== 'string') {
        continue;
      }
      const validState = validateState(obj.state);
      if (!validState) continue;
      out.push({
        id: obj.id,
        name: obj.name,
        savedAt: obj.savedAt,
        state: validState,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function persistSavedScenarios(
  scenarios: SavedScenario[],
  storage?: Pick<Storage, 'setItem'>,
): void {
  if (!storage) return;
  try {
    storage.setItem(SAVES_STORAGE_KEY, JSON.stringify(scenarios));
  } catch {
    // Ignore quota/storage errors.
  }
}

export function upsertSavedScenario(
  scenarios: SavedScenario[],
  name: string,
  state: AppState,
): SavedScenario[] {
  const trimmed = name.trim();
  if (!trimmed) return scenarios;
  const now = new Date().toISOString();
  const existingIdx = scenarios.findIndex(
    (s) => s.name.toLowerCase() === trimmed.toLowerCase(),
  );
  const entry: SavedScenario = {
    id:
      existingIdx >= 0
        ? scenarios[existingIdx]!.id
        : `sc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: trimmed,
    savedAt: now,
    state: cloneAppState(state),
  };

  const next = scenarios.filter((_, idx) => idx !== existingIdx);
  return [entry, ...next];
}

export function deleteSavedScenario(scenarios: SavedScenario[], id: string): SavedScenario[] {
  return scenarios.filter((s) => s.id !== id);
}

export function serializeScenarioFile(state: AppState, name?: string): string {
  return JSON.stringify(
    {
      version: 1,
      name: name?.trim() || 'KBPP Scenario',
      exportedAt: new Date().toISOString(),
      state,
    },
    null,
    2,
  );
}

export function parseScenarioFile(text: string): { state: AppState; name?: string } | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    // Accept either wrapped export format { version, name, state } or raw AppState JSON
    if (obj.state !== undefined) {
      const valid = validateState(obj.state);
      if (!valid) return null;
      return {
        state: valid,
        name: typeof obj.name === 'string' ? obj.name : undefined,
      };
    }
    const direct = validateState(parsed);
    if (!direct) return null;
    return { state: direct };
  } catch {
    return null;
  }
}
