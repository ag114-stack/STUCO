// Cloudinary signed uploads for `media-sign` (API Part 2 §9.9; integration design §9.1.2;
// OQ-GAP-98). PRQ: BP-18, INF-24.
//
// Signing is local: no network call, and the API secret never leaves the function. The server
// fixes every signed parameter (folder, public_id, upload_preset, timestamp), so a client can
// only upload one image to the place the server chose:
//   folder        stuco/{env}/{business|branch|offer}/{entity_id}
//   public_id     20 random base32 characters
//   upload_preset logo_1x1 (business_logo), banner_16x9 (business_banner, branch_banner),
//                 offer_16x9 (offer_image)
// The presets must be configured as **signed** presets in Cloudinary (runbook note), so an
// unsigned upload to them is refused by Cloudinary itself.
//
// Signature (Cloudinary "authentication signatures"): the signed parameters sorted by name,
// joined as `k=v&k=v`, with the API secret appended, SHA-1, lower-case hex.

import type { CloudinaryConfig } from "./env.ts";

export type CloudinaryTarget = "business_logo" | "business_banner" | "branch_banner" | "offer_image";
export type CloudinaryPreset = "logo_1x1" | "banner_16x9" | "offer_16x9";

export const CLOUDINARY_PRESET: Readonly<Record<CloudinaryTarget, CloudinaryPreset>> = {
  business_logo: "logo_1x1",
  business_banner: "banner_16x9",
  branch_banner: "banner_16x9",
  offer_image: "offer_16x9",
};

const FOLDER_KIND: Readonly<Record<CloudinaryTarget, "business" | "branch" | "offer">> = {
  business_logo: "business",
  business_banner: "business",
  branch_banner: "branch",
  offer_image: "offer",
};

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** The string Cloudinary signs: parameters sorted by name, `k=v` joined with `&`. */
export function signaturePayload(params: Readonly<Record<string, string | number>>): string {
  return Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
}

/** SHA-1 hex signature of `params` under `apiSecret`. */
export async function signUpload(
  params: Readonly<Record<string, string | number>>,
  apiSecret: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(signaturePayload(params) + apiSecret),
  );
  return toHex(new Uint8Array(digest));
}

/** 20 random base32 characters (256 is a multiple of 32, so no bias). */
export function randomPublicId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let id = "";
  for (const byte of bytes) id += BASE32[byte % 32];
  return id;
}

export interface UploadTicketInput {
  readonly config: CloudinaryConfig;
  readonly target: CloudinaryTarget;
  readonly entityId: string;
  /** Deployment environment (`stucoEnv()`), part of the folder. */
  readonly env: string;
  readonly nowMs?: number;
  /** Fixed in tests; random otherwise. */
  readonly publicId?: string;
}

export interface CloudinaryUploadTicket {
  readonly provider: "cloudinary";
  readonly upload_url: string;
  readonly api_key: string;
  readonly timestamp: number;
  readonly signature: string;
  readonly folder: string;
  readonly upload_preset: CloudinaryPreset;
  readonly public_id: string;
}

/** Builds the signed upload parameters for one image. */
export async function buildUploadTicket(input: UploadTicketInput): Promise<CloudinaryUploadTicket> {
  const timestamp = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const folder = `stuco/${input.env}/${FOLDER_KIND[input.target]}/${input.entityId.toLowerCase()}`;
  const publicId = input.publicId ?? randomPublicId();
  const preset = CLOUDINARY_PRESET[input.target];
  const signature = await signUpload(
    { folder, public_id: publicId, timestamp, upload_preset: preset },
    input.config.apiSecret,
  );
  return {
    provider: "cloudinary",
    upload_url: `https://api.cloudinary.com/v1_1/${encodeURIComponent(input.config.cloudName)}/image/upload`,
    api_key: input.config.apiKey,
    timestamp,
    signature,
    folder,
    upload_preset: preset,
    public_id: publicId,
  };
}
