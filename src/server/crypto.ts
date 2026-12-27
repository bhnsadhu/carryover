import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const randomToken = () => randomBytes(32).toString("base64url");

export function sameText(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}

/** Encrypts and signs with keys derived from APP_SECRET, one key per job. */
export class Vault {
  readonly #sealing: Buffer;
  readonly #signing: Buffer;

  constructor(secret: string) {
    const derive = (purpose: string) => Buffer.from(hkdfSync("sha256", secret, "carryover", purpose, 32));
    this.#sealing = derive("seal v1");
    this.#signing = derive("sign v1");
  }

  /**
   * `context` names what the value is and who it belongs to. A sealed value copied into
   * another row or column will not open there.
   */
  seal(text: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#sealing, iv).setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
  }

  open(sealed: string, context: string): string {
    const [version, data] = sealed.split(".");
    if (version !== "v1" || !data) throw new Error("Unknown encryption format");
    const bytes = Buffer.from(data, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", this.#sealing, bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context)).setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  }

  sign(text: string, purpose: string): string {
    return createHmac("sha256", this.#signing).update(`${purpose}\n${text}`).digest("base64url");
  }

  isSigned(text: string, purpose: string, signature: string): boolean {
    return sameText(this.sign(text, purpose), signature);
  }
}
