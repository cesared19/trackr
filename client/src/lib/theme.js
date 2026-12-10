// Theme choice shared with co-bord (same localStorage key "theme" and the .dark class on <html>),
// so Whiteboards follows Trackr's switch.
import { useEffect, useState } from 'react';

const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export function readTheme() {
  try {
    const v = localStorage.getItem('theme');
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(choice = readTheme()) {
  const dark = choice === 'dark' || (choice === 'system' && media().matches);
  document.documentElement.classList.toggle('dark', dark);
  window.dispatchEvent(new Event('themechange'));
}

export function useTheme() {
  const [choice, setChoice] = useState(readTheme);
  useEffect(() => {
    applyTheme(choice);
    try {
      if (choice === 'system') localStorage.removeItem('theme');
      else localStorage.setItem('theme', choice);
      // the Whiteboards iframe (same origin) gets a storage event and follows
    } catch { /* storage unavailable */ }
    if (choice !== 'system') return;
    const m = media();
    const onChange = () => applyTheme('system');
    m.addEventListener('change', onChange);
    return () => m.removeEventListener('change', onChange);
  }, [choice]);
  useEffect(() => {
    const onStorage = (e) => e.key === 'theme' && setChoice(readTheme());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return [choice, setChoice];
}
