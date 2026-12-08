declare module 'onnxruntime-web' {
  export interface WasmEnv {
    wasmPaths?: string | Record<string, string>;
    numThreads?: number;
    proxy?: boolean;
  }

  export const env: {
    wasm: WasmEnv;
  };

  export class Tensor {
    readonly data: Float32Array | Int32Array | Uint8Array | BigInt64Array;
    readonly dims: readonly number[];
    readonly type: string;
    constructor(
      type: 'float32' | 'int32' | 'uint8' | 'int64',
      data: Float32Array | Int32Array | Uint8Array | BigInt64Array,
      dims: readonly number[]
    );
  }

  export interface InferenceSession {
    readonly inputNames: readonly string[];
    readonly outputNames: readonly string[];
    run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
    release(): Promise<void>;
  }

  export namespace InferenceSession {
    function create(
      buffer: Uint8Array | ArrayBuffer | string,
      options?: { executionProviders?: string[]; graphOptimizationLevel?: string }
    ): Promise<InferenceSession>;
  }
}
