import { useEffect } from 'react';

import { signInUrl } from './session';

export default function RedirectToSignIn() {
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    window.location.replace(signInUrl(pathname + search + hash));
  }, []);
  return null;
}
