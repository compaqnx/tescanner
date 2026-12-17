import { useCallback, useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface EvxWindow extends Window {
  __evxInstallPrompt?: BeforeInstallPromptEvent | null;
}

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() => {
    if (typeof window === 'undefined') return null;
    return (window as EvxWindow).__evxInstallPrompt ?? null;
  });
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true
    );
  });

  const isIos =
    typeof navigator !== 'undefined' &&
    (/iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  useEffect(() => {
    const win = window as EvxWindow;
    const mq = window.matchMedia('(display-mode: standalone)');

    const syncStandalone = () => {
      if (mq.matches || (window.navigator as { standalone?: boolean }).standalone === true) {
        setIsInstalled(true);
      }
    };
    const syncCaptured = () => {
      if (win.__evxInstallPrompt) setDeferredPrompt(win.__evxInstallPrompt);
    };
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      const ev = e as BeforeInstallPromptEvent;
      win.__evxInstallPrompt = ev;
      setDeferredPrompt(ev);
    };
    const onAppInstalled = () => {
      win.__evxInstallPrompt = null;
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    syncStandalone();
    syncCaptured();
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('evx:install-prompt-ready', syncCaptured);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener('evx:app-installed', onAppInstalled);
    mq.addEventListener('change', syncStandalone);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('evx:install-prompt-ready', syncCaptured);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener('evx:app-installed', onAppInstalled);
      mq.removeEventListener('change', syncStandalone);
    };
  }, []);

  const triggerInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const win = window as EvxWindow;
    const promptEvent = deferredPrompt ?? win.__evxInstallPrompt ?? null;
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      win.__evxInstallPrompt = null;
      setDeferredPrompt(null);
      if (outcome === 'accepted') setIsInstalled(true);
      return outcome;
    } catch {
      return 'unavailable';
    }
  }, [deferredPrompt]);

  return {
    isInstalled,
    isIos,
    canNativePrompt: Boolean(deferredPrompt),
    triggerInstall,
  };
}
