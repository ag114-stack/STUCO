// Public API of @stuco/core/qr (ADR-016). Import from here, not from the individual files.

export {
  BACKUP_SUFFIX_LENGTH,
  BACKUP_WINDOW_SECONDS,
  BACKUP_WINDOW_TOLERANCE,
  CROCKFORD_ALPHABET,
  DEVICE_SECRET_BYTES,
  MEMBER_CODE_LENGTH,
  QR_LOCKED_SETTINGS,
  QR_MAC_BYTES,
  QR_NONCE_BYTES,
  QR_TOKEN_MAX_LENGTH,
  QR_TOKEN_VERSION,
  QR_WINDOW_SECONDS,
  QR_WINDOW_TOLERANCE,
  TRAINING_QR_TOKEN,
  type QrErrorCode,
} from "./constants.ts";
export {
  buildToken,
  parseToken,
  verifyToken,
  type BuildTokenInput,
  type ParsedToken,
  type ParseTokenResult,
  type TokenType,
  type VerifyTokenInput,
  type VerifyTokenResult,
} from "./token.ts";
export {
  buildBackupCode,
  canonicalBackupCode,
  isMemberCode,
  parseBackupCode,
  verifyBackupSuffix,
  type ParsedBackupCode,
  type VerifyBackupSuffixInput,
  type VerifyBackupSuffixResult,
} from "./backup.ts";
export {
  base64Decode,
  base64Encode,
  base64UrlDecode,
  base64UrlEncode,
  base64UrlToUuid,
  decodeDeviceSecret,
  decodeSecretBase64,
  decodeSecretByteaHex,
  uuidToBase64Url,
  UUID_BASE64URL_LENGTH,
} from "./base64.ts";
export { constantTimeEqual } from "./bytes.ts";
export { defaultRandomBytes, type RandomBytes } from "./random.ts";
export { hmacSha256, sha256, SHA256_BLOCK_BYTES, SHA256_DIGEST_BYTES } from "./sha256.ts";
export { timeWindow } from "./window.ts";
