import { mkdirSync } from 'fs';
import { resolve } from 'path';
import { getPositiveIntegerSetting, getUploadTempDirectory } from '../../config/upload.config';

const MB = 1024 * 1024;

/** Caminho onde a interface S3 responde (endpoint = https://<api>/s3, path-style). */
export const S3_BASE_PATH = '/s3';

/** Onde ficam PUTs em trânsito e partes de multipart até irem para o Drive. */
export function getS3SpoolDirectory(value = process.env.SID3_S3_SPOOL_DIR): string {
  const directory = resolve(value?.trim() || resolve(getUploadTempDirectory(), 's3'));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return directory;
}

/** Tamanho máximo de um PUT simples ou de uma parte de multipart (S3: 5 GiB). */
export function getS3MaxPartBytes(value = process.env.SID3_S3_MAX_PART_MB): number {
  return getPositiveIntegerSetting(value, 5 * 1024, 'SID3_S3_MAX_PART_MB') * MB;
}

/** Uploads multipart sem Complete/Abort são descartados depois deste prazo. */
export function getS3MultipartTtlMs(value = process.env.SID3_S3_MULTIPART_TTL_HOURS): number {
  return getPositiveIntegerSetting(value, 24, 'SID3_S3_MULTIPART_TTL_HOURS') * 60 * 60 * 1000;
}
