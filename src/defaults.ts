import type { Range } from './pert.ts';
import type { HouseholdInput, SimSettings } from './simulate.ts';

function cloneRange(r: Range): Range {
  return { min: r.min, mode: r.mode, max: r.max };
}

export const DEFAULT_INPUT: HouseholdInput = [
  {
    name: 'Adult 1',
    openPlay: { min: 40, mode: 100, max: 180 },
    events: { min: 0, mode: 12, max: 30 },
    courtHours: { min: 0, mode: 15, max: 50 },
    indoorPct: { min: 20, mode: 45, max: 80 },
  },
  {
    name: 'Adult 2',
    openPlay: { min: 30, mode: 80, max: 150 },
    events: { min: 0, mode: 8, max: 24 },
    courtHours: { min: 0, mode: 10, max: 40 },
    indoorPct: { min: 20, mode: 45, max: 80 },
  },
  {
    name: 'Kid 1',
    openPlay: { min: 0, mode: 20, max: 60 },
    events: { min: 0, mode: 2, max: 8 },
    courtHours: { min: 0, mode: 0, max: 0 },
    indoorPct: { min: 20, mode: 50, max: 80 },
  },
  {
    name: 'Kid 2',
    openPlay: { min: 0, mode: 20, max: 60 },
    events: { min: 0, mode: 2, max: 8 },
    courtHours: { min: 0, mode: 0, max: 0 },
    indoorPct: { min: 20, mode: 50, max: 80 },
  },
];

export const DEFAULT_SETTINGS: SimSettings = {
  iterations: 10000,
  seed: 12345,
  rhoAdults: 0.8,
  rhoKids: 0.8,
  rhoAdultKid: 0.5,
  kidsOnlyWithParent: true,
};

export function cloneInput(input: HouseholdInput): HouseholdInput {
  return [
    {
      name: input[0].name,
      openPlay: cloneRange(input[0].openPlay),
      events: cloneRange(input[0].events),
      courtHours: cloneRange(input[0].courtHours),
      indoorPct: cloneRange(input[0].indoorPct),
    },
    {
      name: input[1].name,
      openPlay: cloneRange(input[1].openPlay),
      events: cloneRange(input[1].events),
      courtHours: cloneRange(input[1].courtHours),
      indoorPct: cloneRange(input[1].indoorPct),
    },
    {
      name: input[2].name,
      openPlay: cloneRange(input[2].openPlay),
      events: cloneRange(input[2].events),
      courtHours: cloneRange(input[2].courtHours),
      indoorPct: cloneRange(input[2].indoorPct),
    },
    {
      name: input[3].name,
      openPlay: cloneRange(input[3].openPlay),
      events: cloneRange(input[3].events),
      courtHours: cloneRange(input[3].courtHours),
      indoorPct: cloneRange(input[3].indoorPct),
    },
  ];
}

export function cloneSettings(s: SimSettings): SimSettings {
  return { ...s };
}
