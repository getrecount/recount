export type AuthUser = {
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  email: string | null;
  emails: string[];
  imageUrl: string | null;
};

export type AuthState = {
  isLoaded: boolean;
  isSignedIn: boolean;
  getToken: () => Promise<string | null>;
};

export type SignOut = (options?: { redirectUrl?: string }) => Promise<void>;
