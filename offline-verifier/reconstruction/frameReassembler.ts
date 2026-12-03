import { QrFrame, sha256Hex8 } from "../qr-transport/qrFrames.js";

export class QrFrameReassembler {
  private sessionId: string | null = null;
  private totalFrames: number | null = null;
  private readonly frames = new Map<number, string>();

  addFrame(rawFrame: string): {
    accepted: boolean;
    reason?: string;
    complete: boolean;
  } {
    let parsed: QrFrame;
    try {
      parsed = JSON.parse(rawFrame) as QrFrame;
    } catch {
      return { accepted: false, reason: "Invalid JSON frame", complete: false };
    }

    if (
      parsed.v !== 1 ||
      typeof parsed.sid !== "string" ||
      typeof parsed.idx !== "number" ||
      typeof parsed.tot !== "number" ||
      typeof parsed.chk !== "string" ||
      typeof parsed.data !== "string"
    ) {
      return { accepted: false, reason: "Malformed QR frame header", complete: false };
    }

    if (parsed.tot < 1 || parsed.idx < 0 || parsed.idx >= parsed.tot) {
      return { accepted: false, reason: "Frame index out of bounds", complete: false };
    }

    if (sha256Hex8(parsed.data) !== parsed.chk) {
      return { accepted: false, reason: "Frame checksum mismatch", complete: false };
    }

    if (this.sessionId === null) {
      this.sessionId = parsed.sid;
      this.totalFrames = parsed.tot;
    } else if (this.sessionId !== parsed.sid || this.totalFrames !== parsed.tot) {
      return {
        accepted: false,
        reason: "Frame belongs to a different presentation session",
        complete: false,
      };
    }

    // Duplicate frames are safely ignored/idempotent
    if (!this.frames.has(parsed.idx)) {
      this.frames.set(parsed.idx, parsed.data);
    }

    return { accepted: true, complete: this.isComplete() };
  }

  isComplete(): boolean {
    return this.totalFrames !== null && this.frames.size === this.totalFrames;
  }

  missingIndices(): number[] {
    if (this.totalFrames === null) return [];
    const missing: number[] = [];
    for (let i = 0; i < this.totalFrames; i++) {
      if (!this.frames.has(i)) missing.push(i);
    }
    return missing;
  }

  reassemble<T = unknown>(): T {
    if (!this.isComplete() || this.totalFrames === null) {
      throw new Error(
        `Incomplete presentation; missing frames: ${this.missingIndices().join(", ")}`
      );
    }
    const ordered: string[] = [];
    for (let i = 0; i < this.totalFrames; i++) {
      ordered.push(this.frames.get(i)!);
    }
    const combinedB64 = ordered.join("");
    const jsonText = Buffer.from(combinedB64, "base64url").toString("utf-8");
    return JSON.parse(jsonText) as T;
  }
}
