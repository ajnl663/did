export interface WalletQrFrame {
  v: 1;
  sid: string;
  idx: number;
  tot: number;
  chk: string;
  data: string;
}

export interface QrScanSessionState {
  sessionId: string;
  total: number;
  receivedCount: number;
  complete: boolean;
  frames: Map<number, string>;
}

export function createQrScanSession(firstFrameJson: string): QrScanSessionState {
  const parsed = JSON.parse(firstFrameJson) as WalletQrFrame;
  if (parsed.v !== 1 || !parsed.sid || parsed.tot < 1 || parsed.idx < 0 || parsed.idx >= parsed.tot) {
    throw new Error("Invalid DIDWORK QR frame");
  }
  const frames = new Map<number, string>([[parsed.idx, parsed.data]]);
  return {
    sessionId: parsed.sid,
    total: parsed.tot,
    receivedCount: frames.size,
    complete: frames.size === parsed.tot,
    frames,
  };
}

export function addQrFrame(
  session: QrScanSessionState,
  frameJson: string
): QrScanSessionState {
  const parsed = JSON.parse(frameJson) as WalletQrFrame;
  if (parsed.v !== 1 || parsed.sid !== session.sessionId || parsed.tot !== session.total) {
    throw new Error("Mismatched QR frame session");
  }
  if (parsed.idx < 0 || parsed.idx >= parsed.tot) {
    throw new Error("QR frame index out of bounds");
  }
  session.frames.set(parsed.idx, parsed.data);
  session.receivedCount = session.frames.size;
  session.complete = session.frames.size === session.total;
  return session;
}
