// Engine-owned names shown by the synth (categories, parameter labels): Polish -> English.
export const names: Record<string, string> = {
  'Bas': 'Bass',
  'Klawisze': 'Keys',
  'Dzwonki': 'Bells',
  'Dęte/Smyczki': 'Brass/Strings',
  'Lead Ostry': 'Lead Sharp',
  'Zjazd': 'Downlifter',
};

// Names the engine keeps in English: English -> Polish. (The built-in presets have names of their own,
// the same in every language: crates/engine/src/poly/own.rs and hybrid.rs.)
export const plNames: Record<string, string> = {
  'Clean': 'Czysty',
  'Free': 'Swobodna',
};
