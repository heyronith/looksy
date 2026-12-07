/**
 * Main-thread wrapper around the decoder worker (Task 05.3).
 */

import type { DecoderToHost, DecoderTraceMessage, HostToDecoder } from "./decoderService";
import type { DecoderV2Candidate, KeyCentreDegrees } from "./types";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Request = DistributiveOmit<HostToDecoder, "requestId">;

type Pending = {
  resolve: (msg: DecoderToHost) => void;
  reject: (err: Error) => void;
};

export type DecodeResult = {
  candidates: DecoderV2Candidate[];
  /** Decode time inside the worker. */
  latencyMs: number;
  /** postMessage → result round trip on the main thread. */
  roundTripMs: number;
};

export class DecoderClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private ready = false;

  get isReady(): boolean {
    return this.ready;
  }

  /** Spawn the worker, load the lexicon and build templates. Resolves to lexicon size. */
  async init(options: {
    keys: Record<string, KeyCentreDegrees>;
    lexiconUrl?: string;
    candidatePoolSize?: number;
  }): Promise<number> {
    this.dispose();
    const worker = new Worker(new URL("./decoder.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (ev: MessageEvent<DecoderToHost>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.requestId);
      if (!p) return;
      this.pending.delete(msg.requestId);
      if (msg.type === "error") p.reject(new Error(msg.message));
      else p.resolve(msg);
    };
    worker.onerror = (e) => this.failAll(new Error(e.message || "decoder worker error"));
    worker.onmessageerror = () => this.failAll(new Error("decoder worker message error"));
    this.worker = worker;

    const res = await this.request({
      type: "init",
      keys: options.keys,
      lexiconUrl: options.lexiconUrl,
      candidatePoolSize: options.candidatePoolSize,
    });
    if (res.type !== "ready") throw new Error(`unexpected decoder response: ${res.type}`);
    this.ready = true;
    return res.lexiconWords;
  }

  /** Rebuild templates for new key centres (e.g. after a display / layout change). */
  async setKeys(keys: Record<string, KeyCentreDegrees>): Promise<void> {
    const res = await this.request({ type: "set_keys", keys });
    if (res.type !== "ready") throw new Error(`unexpected decoder response: ${res.type}`);
  }

  async decode(
    trace: DecoderTraceMessage,
    options?: {
      alignSigmaDeg?: number;
      fixationBiasDeg?: [number, number];
      dispersionDeg?: number;
    },
  ): Promise<DecodeResult> {
    if (!this.ready) throw new Error("decoder not ready");
    const t0 = performance.now();
    const res = await this.request({
      type: "decode",
      trace,
      alignSigmaDeg: options?.alignSigmaDeg,
      fixationBiasDeg: options?.fixationBiasDeg,
      dispersionDeg: options?.dispersionDeg,
    });
    if (res.type !== "decode_result") {
      throw new Error(`unexpected decoder response: ${res.type}`);
    }
    return {
      candidates: res.candidates,
      latencyMs: res.latencyMs,
      roundTripMs: performance.now() - t0,
    };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.failAll(new Error("decoder disposed"));
  }

  private request(req: Request): Promise<DecoderToHost> {
    const worker = this.worker;
    if (!worker) return Promise.reject(new Error("decoder not initialized"));
    const requestId = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      worker.postMessage({ ...req, requestId } as HostToDecoder);
    });
  }

  private failAll(err: Error): void {
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const p of pending) p.reject(err);
  }
}
