/** Vite/Vitest `?raw` imports: the file's text. Used to test public/sw.js as the browser loads it. */
declare module '*?raw' {
  const source: string;
  export default source;
}
