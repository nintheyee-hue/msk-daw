// Coloured flat artwork of MSK's own instruments (viewBox 0 0 100 100, no background), in the
// style of the effect artwork in fxArt.ts. Rendered via innerHTML by DeviceIcon inside a round
// plate (a round plate means "instrument"), so keep them static markup without ids.

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" width="100%" height="100%">${body}</svg>`;
const K = '#1E1E24';

/** MSK's built-in instruments, as the Channel Rack's "Add channel" menu offers them. */
export type BuiltinInstrument = 'synth' | 'hybrid' | 'keys' | 'musicbox';

export const INST_ART: Record<BuiltinInstrument, string> = {
  synth: svg(`
  <rect x="8" y="22" width="84" height="58" rx="9" fill="#2563EB" stroke="${K}" stroke-width="3"/>
  <rect x="16" y="30" width="44" height="28" rx="4" fill="#0B1E4A"/>
  <polyline points="20,52 32,36 32,52 44,36 44,52 56,36" stroke="#60E0FF" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>
  <circle cx="74" cy="38" r="8" fill="#BFDBFE" stroke="${K}" stroke-width="2.5"/>
  <line x1="74" y1="38" x2="74" y2="31" stroke="${K}" stroke-width="3" stroke-linecap="round"/>
  <circle cx="74" cy="62" r="8" fill="#BFDBFE" stroke="${K}" stroke-width="2.5"/>
  <line x1="74" y1="62" x2="80" y2="58" stroke="${K}" stroke-width="3" stroke-linecap="round"/>
  <rect x="16" y="64" width="44" height="8" rx="3" fill="#93C5FD"/>`),
  hybrid: svg(`
  <circle cx="38" cy="50" r="30" fill="#F59E0B" stroke="${K}" stroke-width="3"/>
  <circle cx="38" cy="50" r="21" stroke="#B45309" stroke-width="2.5"/>
  <circle cx="38" cy="50" r="13" stroke="#B45309" stroke-width="2.5"/>
  <circle cx="38" cy="50" r="5" fill="#FEF3C7" stroke="${K}" stroke-width="2.5"/>
  <rect x="50" y="30" width="42" height="40" rx="7" fill="#2563EB" stroke="${K}" stroke-width="3"/>
  <polyline points="56,56 64,42 72,56 80,42 86,50" stroke="#60E0FF" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>`),
  // Infinite Instruments: the MSK skull (flat, no ids)
  keys: svg(`
  <path d="M50 6C25 6 10 24 10 46c0 14 6 23 15 29l1 8c0 4 3 7 7 7h34c4 0 7-3 7-7l1-8c9-6 15-15 15-29C90 24 75 6 50 6z" fill="#E9E0C8" stroke="${K}" stroke-width="3"/>
  <path d="M16 50C16 30 28 14 46 10" stroke="#FFFBEA" stroke-width="3" stroke-linecap="round"/>
  <path d="M84 56c0 8-4 14-10 18" stroke="#B5A57F" stroke-width="4" stroke-linecap="round"/>
  <ellipse cx="33" cy="48" rx="11" ry="12" fill="#0A0605" stroke="${K}" stroke-width="2"/>
  <ellipse cx="67" cy="48" rx="11" ry="12" fill="#0A0605" stroke="${K}" stroke-width="2"/>
  <circle cx="33" cy="50" r="3.2" fill="#FF3B30"/><circle cx="67" cy="50" r="3.2" fill="#FF3B30"/>
  <path d="M50 58l-6 13h12z" fill="#0A0605"/>
  <path d="M33 88V80m9 8V80m8 8V80m8 8V80m9 8V80" stroke="${K}" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M52 10l-4 7 4 5-3 7" stroke="#6A5841" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`),
  musicbox: svg(`
  <path d="M8 46h66v32a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4z" fill="#B45309" stroke="${K}" stroke-width="3"/>
  <path d="M4 30l8-12h58l8 12z" fill="#F59E0B" stroke="${K}" stroke-width="3"/>
  <rect x="4" y="30" width="74" height="16" rx="2" fill="#FBBF24" stroke="${K}" stroke-width="3"/>
  ${[18, 26, 34, 42, 50].map((x, i) => `<rect x="${x}" y="54" width="5" height="${20 - i * 3}" rx="2" fill="#E5E7EB" stroke="${K}" stroke-width="2"/>`).join('')}
  <circle cx="62" cy="62" r="6" fill="#FDE68A" stroke="${K}" stroke-width="2.5"/>
  <path d="M74 60h12v-10" stroke="${K}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="86" cy="46" r="5" fill="#FDE68A" stroke="${K}" stroke-width="2.5"/>`),
};
