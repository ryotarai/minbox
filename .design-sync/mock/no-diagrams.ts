// Stands in for mermaid and @viz-js/viz in the design-system bundle (cfg.tsconfig → tsconfig.bundle.json
// paths). Diagram (web/src/components/Diagram.tsx) loads them only when a message has a ```mermaid or
// ```dot block; bundled they would be about 5 MB of a 14 MB bundle (the upload takes 12 MB at most).
// Here a diagram block shows Diagram's own error state instead of the drawing.
const unavailable = (): Promise<never> => Promise.reject(new Error('Diagrams are not drawn in the minbox design system bundle'))

const mermaid = { initialize() {}, render: unavailable }
export default mermaid
export const instance = unavailable
