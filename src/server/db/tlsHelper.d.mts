export interface DbSslConfig {
  rejectUnauthorized: true;
  ca?: string;
  servername?: string;
}

export type EnvLookup = (key: string) => string;

export function isIPv4Literal(host: string): boolean;
export function stripSslQueryParamsFromUrl(rawUrl: string): string;
export function parseAndValidatePemCa(rawInput: string, sourceLabel?: string): string;
export function resolveSupabaseCaPem(envLookup?: EnvLookup): string;
export function resolveSupabaseSslConfig(
  connectionString: string,
  hostname?: string,
  envLookup?: EnvLookup,
): DbSslConfig;
export function resolveLocalSslConfig(
  connectionString: string,
  hostname?: string,
  envLookup?: EnvLookup,
): DbSslConfig | undefined;
export function createSupabasePoolOptions(
  connectionString: string,
  extraOptions?: Record<string, unknown>,
  envLookup?: EnvLookup,
): Record<string, unknown>;
