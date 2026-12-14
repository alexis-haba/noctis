export interface CertPaths {
  key: string;
  cert: string;
  ca: string;
  ips: string[];
}
export function lanAddresses(): string[];
export function ensureCerts(options?: { force?: boolean }): Promise<CertPaths>;
