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

export interface AppState {
  input: HouseholdInput;
  settings: SimSettings;
  pricing: PricingConfig;
}

export function defaultState(): AppState {
  return {
    input: cloneInput(DEFAULT_INPUT),
    settings: cloneSettings(DEFAULT_SETTINGS),
    pricing: clonePricing(DEFAULT_PRICING),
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

  if (!c.gopb || typeof c.gopb !== 'object') return null;
  const gopb = c.gopb as Record<string, unknown>;
  if (
    typeof gopb.keep !== 'boolean' ||
    !isFiniteNonNeg(gopb.familyFee) ||
    !isFiniteNonNeg(gopb.dailyDiscount) ||
    (gopb.coveredRule !== 'allPaidAdults' && gopb.coveredRule !== 'anyPaidAdult')
  ) {
    return null;
  }

  if (typeof c.freedomAllowsGoldenAddOn !== 'boolean') return null;

  return {
    rates: parsedRates as Record<(typeof TIERS)[number], UsageRates>,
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
      junior: kid.junior,
    },
    gopb: {
      keep: gopb.keep,
      familyFee: gopb.familyFee,
      dailyDiscount: gopb.dailyDiscount,
      coveredRule: gopb.coveredRule,
    },
    freedomAllowsGoldenAddOn: c.freedomAllowsGoldenAddOn,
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

  return {
    input: [p0, p1, p2, p3],
    settings,
    pricing,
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
