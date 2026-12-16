import { indexFrame } from './gifPalette.js';

self.onmessage = event => {
  const result = indexFrame(event.data);
  self.postMessage(result, [result.index.buffer]);
};
