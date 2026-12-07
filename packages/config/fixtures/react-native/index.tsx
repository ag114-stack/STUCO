// The preset compiles JSX with the automatic runtime; React types come from the app itself.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- JSX typing requires the global namespace
  namespace JSX {
    interface IntrinsicElements {
      view: { testID?: string };
    }
  }
}
export {};
