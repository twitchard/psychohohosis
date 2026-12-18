// Shared microphone stream, held for the whole visit.
//
// The browser's mic permission is per-origin: once granted it stays
// granted for this site (until the user revokes it in the browser).
// But getUserMedia still shows the permission prompt the FIRST time,
// and the challenge timer used to start while that prompt was on
// screen. So the mic is acquired BEFORE the countdown/timer (see
// DaySession), and the stream is held here — module-level, so starting
// a second challenge reuses the already-granted stream instead of
// calling getUserMedia again. LiveSession never stops these tracks:
// the mic module owns them, and the stream is released only when the
// page goes away (pagehide).
//
// Two things this does NOT do: it cannot make the permission persist
// across visits — that is the browser's decision, not the app's — and
// no UI copy claims otherwise. Holding the stream does keep the
// browser's mic indicator on until the page is closed; that is the
// price of reuse.

let sharedStream: MediaStream | null = null;
let sharedPromise: Promise<MediaStream> | null = null;

const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
};

function isLive(stream: MediaStream | null): stream is MediaStream {
  return (
    !!stream &&
    stream.getAudioTracks().some((t) => t.readyState === "live")
  );
}

/** The held stream when it is still live, else null. */
export function getLiveMicStream(): MediaStream | null {
  return isLive(sharedStream) ? sharedStream : null;
}

/** Acquire the mic, reusing the held stream when it is still live.
 *  Concurrent callers share one getUserMedia call. Rejects with the
 *  browser's own error (NotAllowedError when blocked, NotFoundError
 *  when there is no mic). Only ever called after the user taps Start. */
export async function acquireMic(): Promise<MediaStream> {
  const live = getLiveMicStream();
  if (live) return live;
  if (sharedPromise) return sharedPromise;
  sharedPromise = navigator.mediaDevices
    .getUserMedia(MIC_CONSTRAINTS)
    .then(
      (stream) => {
        sharedStream = stream;
        sharedPromise = null;
        return stream;
      },
      (err) => {
        sharedPromise = null;
        throw err;
      },
    );
  return sharedPromise;
}

/** Stop all held tracks and forget the stream (pagehide). */
export function releaseMic(): void {
  if (sharedStream) {
    for (const track of sharedStream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Already stopped.
      }
    }
    sharedStream = null;
  }
  sharedPromise = null;
}

/** Human-readable reason a mic request failed. */
export function micErrorMessage(err: unknown): string {
  if (err instanceof DOMException || (err as Error)?.name) {
    const name = (err as Error).name;
    if (name === "NotAllowedError")
      return "Microphone access was blocked — allow the microphone for this site (check the mic icon in the address bar) and try again.";
    if (name === "NotFoundError")
      return "No microphone was found on this device.";
    if (name === "NotReadableError")
      return "The microphone couldn't be opened — it may be in use by another app.";
    if (name === "SecurityError")
      return "The microphone is blocked in this context — the page needs a secure (https) connection.";
  }
  return err instanceof Error ? err.message : "Could not access the microphone.";
}
