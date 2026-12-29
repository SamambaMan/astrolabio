import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import i18n from '../i18n';

afterEach(async () => {
  cleanup();
  try {
    localStorage.clear();
  } catch {
    // ignore unavailable storage
  }
  if (i18n.language !== 'en') {
    await i18n.changeLanguage('en');
  }
  document.documentElement.lang = 'en';
  // Share-link tests set location.hash; always reset it so tests stay isolated.
  try {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  } catch {
    // ignore unavailable history
  }
});
