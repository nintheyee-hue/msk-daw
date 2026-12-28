/**
 * The interface zoom where it is a style of the page (the browser build): what the screen measures is
 * then scaled, while `left` and `top` are not. 1 in the app, whose window zooms itself.
 */
export const pageZoom = (): number => parseFloat((document.documentElement?.style as (CSSStyleDeclaration & { zoom: string }) | undefined)?.zoom ?? '') || 1;
