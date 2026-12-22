import '@testing-library/jest-dom';
import { configure } from '@testing-library/react';

// How long findBy and waitFor wait: the default second isn't always enough on a
// busy machine.
configure({ asyncUtilTimeout: 5000 });

Object.defineProperty(navigator, 'clipboard', {
  value: { writeText: () => Promise.resolve() },
  configurable: true
});
