// Vite fingerprints the WASM variants from the installed package. Only the
// selected variant is downloaded, and only after Shared set is requested.
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import moduleJs from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import moduleWasm from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import simdJs from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import simdWasm from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import scalarJs from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url';
import scalarWasm from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.wasm?url';

const MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

export async function createSegmenter(signal, cpuOnly) {
  const [simd, response] = await Promise.all([
    FilesetResolver.isSimdSupported(),
    fetch(MODEL, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' }),
  ]);
  if (!response.ok) throw new Error('The cutout model could not be downloaded.');
  const modelAssetBuffer = new Uint8Array(await response.arrayBuffer());
  const fileset = typeof document === 'undefined'
    ? { wasmLoaderPath: moduleJs, wasmBinaryPath: moduleWasm }
    : { wasmLoaderPath: simd ? simdJs : scalarJs, wasmBinaryPath: simd ? simdWasm : scalarWasm };
  const make = (delegate) => ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer, delegate },
    runningMode: 'VIDEO',
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  });
  if (!cpuOnly && !signal.aborted) {
    try {
      return { segmenter: await make('GPU'), backend: 'GPU' };
    } catch {
      // CPU uses the same model bytes and needs no second model download.
    }
  }
  if (signal.aborted) return null;
  return { segmenter: await make('CPU'), backend: 'CPU' };
}
