export type ApiKey = {
  id: string;
  project: string;
  name: string;
  sandbox: boolean;
  dateCreated: string;
  lastUsed: string | null;
};

export type CreatedApiKey = ApiKey & {
  raw: string;
};
