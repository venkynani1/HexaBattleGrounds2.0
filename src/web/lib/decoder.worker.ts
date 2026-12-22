import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

// Served from our own site. By default the library would fetch it from a public CDN.
prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });

export interface DecodeRequest { id: number; width: number; height: number; pixels: ArrayBuffer }
export interface DecodeReply { id: number; codes: { text: string; corners: { x: number; y: number }[] }[]; error?: string }

addEventListener('message', (event: MessageEvent<DecodeRequest>) => {
  const { id, width, height, pixels } = event.data;
  readBarcodes(new ImageData(new Uint8ClampedArray(pixels), width, height), { formats: ['QRCode'], tryHarder: true, tryInvert: false, maxNumberOfSymbols: 4 }).then(
    (results) => {
      const codes = results.filter((r) => r.isValid).map((r) => ({ text: r.text, corners: [r.position.topLeft, r.position.topRight, r.position.bottomRight, r.position.bottomLeft] }));
      postMessage({ id, codes } satisfies DecodeReply);
    },
    (error: unknown) => postMessage({ id, codes: [], error: String(error) } satisfies DecodeReply),
  );
});
