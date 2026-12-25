/** The trained words (from LiveKit's wake word encoder, Apache-2.0, trained here for "Hey Sri") and the engine that runs them. Only loaded when "Hey Sri" is switched on. */
import engine from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import model from './hey_sri.onnx?url'

export const WAKE_ENGINE = engine
export const WAKE_MODEL = model
