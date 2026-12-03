import crypto from "node:crypto";

export interface QrFrame {
  v: 1;
  sid: string;
  idx: number;
  tot: number;
  chk: string;
  data: string;
}

export function sha256Hex8(input: string): string {
  return crypto.createHash("sha256").update(input, "utf-8").digest("hex").slice(0, 8);
}

export function encodeToQrFrames(
  payload: unknown,
  sessionId: string,
  maxFragmentBytes = 900
): string[] {
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const chunks: string[] = [];
  for (let i = 0; i < encoded.length; i += maxFragmentBytes) {
    chunks.push(encoded.slice(i, i + maxFragmentBytes));
  }
  if (chunks.length === 0) {
    chunks.push("");
  }

  const total = chunks.length;
  return chunks.map((chunk, idx) => {
    const frame: QrFrame = {
      v: 1,
      sid: sessionId,
      idx,
      tot: total,
      chk: sha256Hex8(chunk),
      data: chunk,
    };
    return JSON.stringify(frame);
  });
}
