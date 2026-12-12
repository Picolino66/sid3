export type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  /** Aceita na interface compatível com S3 (Access Key ID = prefix). */
  s3Enabled: boolean;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

export type CreateApiKeyRequest = {
  name: string;
  s3Enabled?: boolean;
};

export type ApiKeyCreated = {
  apiKey: ApiKey;
  secret: string;
};
