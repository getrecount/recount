export type ValidationError = {
  path: string;
  message: string;
};

export type IngestFailure = {
  id: string;
  project: string;
  traceName: string | null;
  errors: ValidationError[];
  sandbox: boolean;
  dateCreated: string;
  dateExpires: string;
};
