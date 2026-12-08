// The MSK skull: a shaded, bone-coloured skull with cracked sutures, deep sockets and red eye glints.
// Rendered via innerHTML; `p` prefixes the gradient ids so several skulls can live in one page.
export const mskSkull = (p = 'msk-') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 240" width="100%" height="100%" aria-hidden="true">
<defs>
<radialGradient id="${p}bone" cx="38%" cy="28%" r="80%">
<stop offset="0" stop-color="#fbf6e8"/><stop offset=".38" stop-color="#e6dcc2"/><stop offset=".72" stop-color="#b9a983"/><stop offset="1" stop-color="#6f6046"/>
</radialGradient>
<radialGradient id="${p}jaw" cx="40%" cy="20%" r="85%">
<stop offset="0" stop-color="#eee4cb"/><stop offset=".55" stop-color="#c3b48f"/><stop offset="1" stop-color="#74654a"/>
</radialGradient>
<radialGradient id="${p}sock" cx="50%" cy="46%" r="58%">
<stop offset="0" stop-color="#000"/><stop offset=".62" stop-color="#0a0605"/><stop offset=".88" stop-color="#2d211a"/><stop offset="1" stop-color="#6a5a42"/>
</radialGradient>
<radialGradient id="${p}nose" cx="50%" cy="35%" r="65%">
<stop offset="0" stop-color="#000"/><stop offset=".7" stop-color="#150d09"/><stop offset="1" stop-color="#4a3c2c"/>
</radialGradient>
<linearGradient id="${p}tooth" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#f6efd9"/><stop offset=".6" stop-color="#d9cdac"/><stop offset="1" stop-color="#9b8c68"/>
</linearGradient>
<radialGradient id="${p}glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ff2a2a" stop-opacity=".9"/><stop offset="1" stop-color="#ff2a2a" stop-opacity="0"/></radialGradient>
<filter id="${p}rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 .25  0 0 0 0 .2  0 0 0 0 .1  0 0 0 .35 0" result="g"/><feComposite in="g" in2="SourceGraphic" operator="in" result="gi"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="gi"/></feMerge></filter>
</defs>
<!-- jaw (behind the skull) -->
<path d="M52 168 C50 196 62 214 80 222 L120 222 C138 214 150 196 148 168 L140 160 L60 160 Z" fill="url(#${p}jaw)" stroke="#3b3022" stroke-width="1.4" filter="url(#${p}rough)"/>
<!-- cranium + face -->
<path d="M100 8 C52 8 20 42 20 86 C20 112 30 128 44 138 C46 146 46 152 50 158 C52 166 60 168 66 168 L134 168 C140 168 148 166 150 158 C154 152 154 146 156 138 C170 128 180 112 180 86 C180 42 148 8 100 8 Z" fill="url(#${p}bone)" stroke="#3b3022" stroke-width="1.6" filter="url(#${p}rough)"/>
<!-- temple / brow shading -->
<path d="M24 88 C26 56 48 28 78 18" fill="none" stroke="#fffaf0" stroke-opacity=".45" stroke-width="4" stroke-linecap="round"/>
<path d="M176 92 C176 70 168 48 152 34" fill="none" stroke="#4a3b27" stroke-opacity=".35" stroke-width="6" stroke-linecap="round"/>
<path d="M30 110 C34 124 40 132 50 138" fill="none" stroke="#4a3b27" stroke-opacity=".4" stroke-width="5" stroke-linecap="round"/>
<path d="M170 110 C166 124 160 132 150 138" fill="none" stroke="#4a3b27" stroke-opacity=".5" stroke-width="5" stroke-linecap="round"/>
<!-- sutures and cracks -->
<path d="M100 10 C96 22 104 30 98 42 C94 52 102 58 99 66" fill="none" stroke="#5b4a33" stroke-width="1.3" stroke-linecap="round"/>
<path d="M100 22 l-6 5 l4 5 l-5 6 M100 34 l7 4 l-3 6" fill="none" stroke="#5b4a33" stroke-width=".9" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M132 22 C128 34 134 40 130 52 C128 60 132 64 128 70" fill="none" stroke="#6a5841" stroke-width="1" stroke-opacity=".75"/>
<path d="M146 54 l-9 3 l3 8 l-8 4 l4 9" fill="none" stroke="#3b3022" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M62 30 C70 38 66 46 74 52" fill="none" stroke="#6a5841" stroke-width="1" stroke-opacity=".7"/>
<!-- brow ridge -->
<path d="M36 82 C52 70 78 72 90 84 C82 88 56 84 36 94 Z" fill="#8d7c5c" fill-opacity=".35"/>
<path d="M164 82 C148 70 122 72 110 84 C118 88 144 84 164 94 Z" fill="#8d7c5c" fill-opacity=".35"/>
<!-- eye sockets -->
<path d="M32 98 C30 80 48 74 66 76 C84 78 94 90 92 108 C90 126 76 134 58 130 C40 126 33 114 32 98 Z" fill="url(#${p}sock)" stroke="#2a1f14" stroke-width="1.6"/>
<path d="M168 98 C170 80 152 74 134 76 C116 78 106 90 108 108 C110 126 124 134 142 130 C160 126 167 114 168 98 Z" fill="url(#${p}sock)" stroke="#2a1f14" stroke-width="1.6"/>
<!-- red eye glints -->
<circle cx="64" cy="106" r="16" fill="url(#${p}glow)"/><circle cx="136" cy="106" r="16" fill="url(#${p}glow)"/>
<circle cx="64" cy="106" r="3.2" fill="#ff4a3d"/><circle cx="136" cy="106" r="3.2" fill="#ff4a3d"/>
<circle cx="63" cy="105" r="1.1" fill="#fff"/><circle cx="135" cy="105" r="1.1" fill="#fff"/>
<!-- cheekbones -->
<path d="M34 130 C38 144 48 152 58 154 C54 146 52 140 54 134" fill="#f7f0dc" fill-opacity=".3"/>
<path d="M166 130 C162 144 152 152 142 154 C146 146 148 140 146 134" fill="#4a3b27" fill-opacity=".28"/>
<!-- nasal cavity -->
<path d="M100 120 C92 130 86 144 90 152 C93 157 98 152 100 148 C102 152 107 157 110 152 C114 144 108 130 100 120 Z" fill="url(#${p}nose)" stroke="#2a1f14" stroke-width="1.3"/>
<path d="M100 138 L100 152" stroke="#c9bb97" stroke-width="1.4"/>
<!-- upper teeth -->
<g stroke="#2e2418" stroke-width="1.1">
<path d="M62 160 h12 v18 q-6 5 -12 0 z" fill="url(#${p}tooth)"/>
<path d="M75 160 h12 v21 q-6 5 -12 0 z" fill="url(#${p}tooth)"/>
<path d="M88 160 h11 v23 q-5.5 5 -11 0 z" fill="url(#${p}tooth)"/>
<path d="M101 160 h11 v23 q-5.5 5 -11 0 z" fill="url(#${p}tooth)"/>
<path d="M113 160 h12 v21 q-6 5 -12 0 z" fill="url(#${p}tooth)"/>
<path d="M126 160 h12 v18 q-6 5 -12 0 z" fill="url(#${p}tooth)"/>
</g>
<!-- lower teeth -->
<g stroke="#2e2418" stroke-width="1.1">
<path d="M66 192 q6 -5 12 0 v14 h-12 z" fill="url(#${p}tooth)"/>
<path d="M79 190 q6 -5 12 0 v16 h-12 z" fill="url(#${p}tooth)"/>
<path d="M92 189 q6 -5 11 0 v17 h-11 z" fill="url(#${p}tooth)"/>
<path d="M104 189 q6 -5 11 0 v17 h-11 z" fill="url(#${p}tooth)"/>
<path d="M116 190 q6 -5 12 0 v16 h-12 z" fill="url(#${p}tooth)"/>
<path d="M129 192 q6 -5 11 0 v14 h-11 z" fill="url(#${p}tooth)"/>
</g>
<path d="M62 186 C80 196 120 196 138 186" fill="none" stroke="#1b1109" stroke-width="2" stroke-opacity=".6"/>
<!-- rim light -->
<path d="M30 70 C36 40 62 18 96 14" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="2" stroke-linecap="round"/>
</svg>
`;
