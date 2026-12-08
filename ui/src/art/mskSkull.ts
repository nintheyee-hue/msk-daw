// The Infinite Audios mark (the infinity ribbon with the level bars), where the MSK skull used to be.
// Rendered via innerHTML like before; `p` is kept so the call sites stay the same.
export const mskSkull = (p = 'msk-') => `<img class="${p}iamark" src="/infinite-mark.png" alt="" draggable="false" aria-hidden="true" style="display:block;width:100%;height:100%;object-fit:contain">`;
