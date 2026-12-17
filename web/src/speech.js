// Turns speech into text on this device. The sound is never sent anywhere for this.
import { pipeline, env } from '@huggingface/transformers';
env.allowRemoteModels = false; env.allowLocalModels = true; env.localModelPath = '/models/'; // the model ships with Clink
env.useBrowserCache = false; env.backends.onnx.wasm.wasmPaths = new URL('/ort/', self.location.origin).href; env.backends.onnx.wasm.numThreads = 1;
let model;
self.onmessage = async ({ data: { id, audio, language } }) => {
  try {
    model ||= pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny', { device: 'wasm', dtype: 'q8' });
    const m = await model; if (!audio) return postMessage({ id, text: '' });
    const r = await m(audio, { language, task: 'transcribe', ...(audio.length > 16000 * 29 && { chunk_length_s: 30, stride_length_s: 5 }) });
    postMessage({ id, text: r.text.trim().replace(/^[[(][^\])]*[\])]$/, '') }); // "[BLANK_AUDIO]" and the like
  } catch (e) { model = null; postMessage({ id, error: String(e.message || e) }); }
};
