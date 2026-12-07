import { createHash, createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

import { hmacSha256, sha256 } from "../../src/qr/index.ts";
import { ascii, filled, fromHex, hex } from "./helpers.ts";

describe("sha256 (NIST FIPS 180-4 vectors)", () => {
  it.each([
    ["empty", "", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    [
      "448-bit",
      "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    ],
    [
      "896-bit",
      "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
      "cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1",
    ],
  ])("%s", (_name, input, expected) => {
    expect(hex(sha256(ascii(input)))).toBe(expected);
  });

  it("one million 'a' characters", () => {
    expect(hex(sha256(filled(1_000_000, 0x61)))).toBe(
      "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
    );
  });

  it("matches node:crypto across every padding boundary and random inputs", () => {
    for (let length = 0; length <= 200; length++) {
      const input = randomBytes(length);
      expect(hex(sha256(new Uint8Array(input)))).toBe(createHash("sha256").update(input).digest("hex"));
    }
  });
});

describe("hmacSha256 (RFC 4231 test cases 1–7)", () => {
  const key131 = filled(131, 0xaa);
  const cases: [string, Uint8Array, Uint8Array, string][] = [
    [
      "1",
      filled(20, 0x0b),
      ascii("Hi There"),
      "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
    ],
    [
      "2: key shorter than the output",
      ascii("Jefe"),
      ascii("what do ya want for nothing?"),
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    ],
    [
      "3",
      filled(20, 0xaa),
      filled(50, 0xdd),
      "773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe",
    ],
    [
      "4",
      fromHex("0102030405060708090a0b0c0d0e0f10111213141516171819"),
      filled(50, 0xcd),
      "82558a389a443c0ea4cc819899f2083a85f0faa3e578f8077a2e3ff46729665b",
    ],
    [
      "6: key larger than the block size",
      key131,
      ascii("Test Using Larger Than Block-Size Key - Hash Key First"),
      "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54",
    ],
    [
      "7: key and data larger than the block size",
      key131,
      ascii(
        "This is a test using a larger than block-size key and a larger than block-size data. " +
          "The key needs to be hashed before being used by the HMAC algorithm.",
      ),
      "9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2",
    ],
  ];

  it.each(cases)("test case %s", (_name, key, data, expected) => {
    expect(hex(hmacSha256(key, data))).toBe(expected);
  });

  it("test case 5: truncation to 128 bits", () => {
    const mac = hmacSha256(filled(20, 0x0c), ascii("Test With Truncation"));
    expect(hex(mac.subarray(0, 16))).toBe("a3b6167473100ee06e0c796c2955552b");
  });

  it("a key of exactly the block size is used as is", () => {
    const key = new Uint8Array(randomBytes(64));
    const data = new Uint8Array(randomBytes(10));
    expect(hex(hmacSha256(key, data))).toBe(createHmac("sha256", key).update(data).digest("hex"));
  });

  it("matches node:crypto for random keys and messages", () => {
    for (let i = 0; i < 200; i++) {
      const key = new Uint8Array(randomBytes(i % 150));
      const data = new Uint8Array(randomBytes((i * 7) % 300));
      expect(hex(hmacSha256(key, data))).toBe(createHmac("sha256", key).update(data).digest("hex"));
    }
  });
});
