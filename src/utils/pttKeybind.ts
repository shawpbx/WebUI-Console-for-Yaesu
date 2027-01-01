import { useCallback, useEffect, useRef, useState } from 'react';

export interface PttKeybindConfig {
  enabled: boolean;
  pttCode: string; // KeyboardEvent.code (e.g. 'Space', 'KeyX', 'F9', 'ControlRight')
  pttLabel: string;
  moxCode: string; // Optional secondary PTT2 / MOX button on QX-18
  moxLabel: string;
  mode: 'momentary' | 'toggle';
}

const STORAGE_KEY = 'yaesu_scu_qx18_ptt_keybind_v1';

export const DEFAULT_PTT_KEYBIND: PttKeybindConfig = {
  enabled: true,
  pttCode: 'Space',
  pttLabel: 'Space',
  moxCode: '',
  moxLabel: 'None',
  mode: 'momentary',
};

export const PTT_KEY_PRESETS: Array<{ code: string; label: string; hint: string }> = [
  { code: 'Space', label: 'Space', hint: 'Standard Spacebar' },
  { code: 'KeyX', label: 'X', hint: 'QX-18 Default' },
  { code: 'F9', label: 'F9', hint: 'Function Key' },
  { code: 'F12', label: 'F12', hint: 'Function Key' },
  { code: 'ScrollLock', label: 'ScrollLock', hint: 'Dedicated HID' },
  { code: 'ControlRight', label: 'Right Ctrl', hint: 'Modifier Key' },
];

export function formatKeyCodeLabel(code: string, key?: string): string {
  if (!code) return 'None';
  if (code === 'Space') return 'Space';
  if (code === 'ControlLeft') return 'Left Ctrl';
  if (code === 'ControlRight') return 'Right Ctrl';
  if (code === 'ShiftLeft') return 'Left Shift';
  if (code === 'ShiftRight') return 'Right Shift';
  if (code === 'AltLeft') return 'Left Alt';
  if (code === 'AltRight') return 'Right Alt';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  if (key && key.length === 1 && key.trim()) return key.toUpperCase();
  return code;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function isFunctionOrSpecialKey(code: string): boolean {
  return (
    /^F([1-9]|1[0-9]|2[0-4])$/.test(code) ||
    code === 'ScrollLock' ||
    code === 'Pause' ||
    code === 'Insert'
  );
}

export function loadPttKeybindConfig(): PttKeybindConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PTT_KEYBIND };
    const parsed = JSON.parse(raw) as Partial<PttKeybindConfig>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      pttCode: typeof parsed.pttCode === 'string' ? parsed.pttCode : DEFAULT_PTT_KEYBIND.pttCode,
      pttLabel:
        typeof parsed.pttLabel === 'string'
          ? parsed.pttLabel
          : formatKeyCodeLabel(parsed.pttCode || DEFAULT_PTT_KEYBIND.pttCode),
      moxCode: typeof parsed.moxCode === 'string' ? parsed.moxCode : '',
      moxLabel:
        typeof parsed.moxLabel === 'string'
          ? parsed.moxLabel
          : formatKeyCodeLabel(parsed.moxCode || ''),
      mode: parsed.mode === 'toggle' ? 'toggle' : 'momentary',
    };
  } catch {
    return { ...DEFAULT_PTT_KEYBIND };
  }
}

export interface UsePttKeybindOptions {
  powerOn: boolean;
  txActive: boolean;
  moxActive: boolean;
  onPttChange: (active: boolean, mode: 'ptt' | 'mox') => void;
}

export function usePttKeybind({
  powerOn,
  txActive,
  moxActive,
  onPttChange,
}: UsePttKeybindOptions) {
  const [config, setConfigState] = useState<PttKeybindConfig>(() => loadPttKeybindConfig());
  const [capturingSlot, setCapturingSlot] = useState<'ptt' | 'mox' | null>(null);
  const [keyHeld, setKeyHeld] = useState(false);

  const latestRef = useRef({
    config,
    capturingSlot,
    powerOn,
    txActive,
    moxActive,
    keyHeld,
    onPttChange,
  });
  latestRef.current = {
    config,
    capturingSlot,
    powerOn,
    txActive,
    moxActive,
    keyHeld,
    onPttChange,
  };

  const updateConfig = useCallback((patch: Partial<PttKeybindConfig>) => {
    setConfigState((prev) => {
      const next: PttKeybindConfig = { ...prev, ...patch };
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const {
        config: cfg,
        capturingSlot: slot,
        powerOn: isPowerOn,
        txActive: isTx,
        moxActive: isMox,
        onPttChange: firePtt,
      } = latestRef.current;

      // Capture mode: bind the next physical key press from QX-18 or keyboard
      if (slot) {
        e.preventDefault();
        e.stopPropagation();
        if (e.code === 'Escape') {
          setCapturingSlot(null);
          return;
        }
        const label = formatKeyCodeLabel(e.code, e.key);
        if (slot === 'ptt') {
          updateConfig({ pttCode: e.code, pttLabel: label, enabled: true });
        } else {
          updateConfig({ moxCode: e.code, moxLabel: label, enabled: true });
        }
        setCapturingSlot(null);
        return;
      }

      if (!cfg.enabled || !isPowerOn) return;
      if (e.repeat) {
        // Prevent browser scroll/click on held Space/key while PTT is held
        if (e.code === cfg.pttCode || (cfg.moxCode && e.code === cfg.moxCode)) {
          if (!isEditableTarget(e.target) || isFunctionOrSpecialKey(e.code)) {
            e.preventDefault();
          }
        }
        return;
      }

      const matchesPtt = Boolean(cfg.pttCode) && e.code === cfg.pttCode;
      const matchesMox = Boolean(cfg.moxCode) && e.code === cfg.moxCode;
      if (!matchesPtt && !matchesMox) return;

      // Do not hijack typing in text fields unless using a dedicated non-typing function key
      if (isEditableTarget(e.target) && !isFunctionOrSpecialKey(e.code)) {
        return;
      }

      // Avoid Space triggering currently focused button click
      e.preventDefault();
      if (document.activeElement instanceof HTMLButtonElement) {
        document.activeElement.blur();
      }

      if (matchesMox) {
        firePtt(!isMox, 'mox');
        return;
      }

      if (cfg.mode === 'toggle') {
        firePtt(!isTx, 'mox');
      } else {
        setKeyHeld(true);
        firePtt(true, 'ptt');
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const { config: cfg, keyHeld: held, onPttChange: firePtt } = latestRef.current;
      if (!cfg.enabled || cfg.mode !== 'momentary') return;
      if (cfg.pttCode && e.code === cfg.pttCode && held) {
        e.preventDefault();
        setKeyHeld(false);
        firePtt(false, 'ptt');
      }
    };

    const releaseOnFocusLoss = () => {
      const { keyHeld: held, onPttChange: firePtt } = latestRef.current;
      if (held) {
        setKeyHeld(false);
        firePtt(false, 'ptt');
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) releaseOnFocusLoss();
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('keyup', handleKeyUp, { capture: true });
    window.addEventListener('blur', releaseOnFocusLoss);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('keyup', handleKeyUp, { capture: true });
      window.removeEventListener('blur', releaseOnFocusLoss);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [updateConfig]);

  return {
    config,
    updateConfig,
    capturingSlot,
    setCapturingSlot,
    keyHeld,
  };
}
