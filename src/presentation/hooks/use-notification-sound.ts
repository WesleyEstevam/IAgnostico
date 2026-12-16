import { useCallback, useEffect, useRef } from "react";

function getAudioContextClass() {
  return window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

/** A short, low-volume chime generated locally; no audio asset is downloaded. */
export function useNotificationSound() {
  const contextRef = useRef<AudioContext | null>(null);

  const unlock = useCallback(() => {
    const AudioContextClass = getAudioContextClass();
    if (!AudioContextClass) return;
    const context = contextRef.current ?? new AudioContextClass();
    contextRef.current = context;
    if (context.state === "suspended") void context.resume();
  }, []);

  const play = useCallback(() => {
    const context = contextRef.current;
    if (!context || context.state !== "running") return;
    const startAt = context.currentTime + 0.01;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(0.055, startAt + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.32);
    gain.connect(context.destination);

    [880, 1320].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, startAt + index * 0.045);
      oscillator.connect(gain);
      oscillator.start(startAt + index * 0.045);
      oscillator.stop(startAt + 0.34);
    });
  }, []);

  useEffect(() => () => {
    const context = contextRef.current;
    contextRef.current = null;
    if (context) void context.close().catch(() => undefined);
  }, []);

  return { unlock, play };
}
