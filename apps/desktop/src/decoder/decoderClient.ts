import type {
  DecoderToHost,
  HostToDecoder,
} from "./decoder.worker";
import type { DecoderV2Candidate, KeyCentreDegrees } from "./types";

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
};

export class DecoderClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private ready = false;

  async init(options: {
    lexiconUrl?: string;
    keys: Record<string, KeyCentreDegrees>;
  }): Promise<number> {
    this.dispose();
    this.worker = new Worker(
      new URL("./decoder.worker.ts", import.meta.url),
      { type: "module" },
    );
    this.worker.onmessage = (ev: MessageEvent<DecoderToHost>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.requestId);
      if (!p) return;
      this.pending.delete(msg.requestId);
      if (msg.type === "error") {
        p.reject(new Error(msg.message));
        return;
      }
      if (msg.type === "ready") {
        this.ready = true;
        p.resolve(msg.lexiconWords);
        return;
      }
      if (msg.type === "decode_result") {
        p.resolve(msg);
      }
    };
    this.worker.onerror = (e) => {
      for (const [, p] of this.pending) {
        p.reject(new Error(e.message || "decoder worker error"));
      }
      this.pending.clear();
    };
    const requestId = this.nextId++;
    const msg: HostToDecoder = {
      type: "init",
      requestId,
      lexiconUrl: options.lexiconUrl ?? "/decoder/lexicon_en_v2.tsv",
      keys: options.keys,
    };
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: (v) => resolve(v as number),
        reject,
      });
      this.worker!.postMessage(msg);
    });
  }

  async setKeys(keys: Record<string, KeyCentreDegrees>): Promise<void> {
    if (!this.worker) throw new Error("decoder not initialized");
    const requestId = this.nextId++;
    const msg: HostToDecoder = { type: "set_keys", requestId, keys };
    await new Promise<void>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: () => resolve(),
        reject,
      });
      this.worker!.postMessage(msg);
    });
  }

  async decode(trace: {
    t_ms: number[];
    x_deg: number[];
    y_deg: number[];
  }): Promise<{ candidates: DecoderV2Candidate[]; latencyMs: number }> {
    if (!this.worker || !this.ready) throw new Error("decoder not ready");
    const requestId = this.nextId++;
    const msg: HostToDecoder = { type: "decode", requestId, trace };
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: (v) =>
          resolve(
            v as { candidates: DecoderV2Candidate[]; latencyMs: number },
          ),
        reject,
      });
      this.worker!.postMessage(msg);
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.pending.clear();
  }
}
