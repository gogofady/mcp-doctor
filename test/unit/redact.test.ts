import { describe, expect, it } from "vitest";
import {
  isEnvReference,
  looksLikeSecretKeyName,
  looksLikeSecretValue,
  REDACTED,
  redactArgs,
  redactConfigValue,
  redactRecord,
  redactText,
  shannonEntropy,
} from "../../src/util/redact.js";

describe("util/redact", () => {
  it("computes Shannon entropy accurately", () => {
    expect(shannonEntropy("")).toBe(0);
    expect(shannonEntropy("aaaa")).toBe(0);
    expect(shannonEntropy("abcd1234EFGH5678ijkl")).toBeGreaterThan(3.8);
  });

  it("recognizes env/input variable references and safe placeholders", () => {
    expect(isEnvReference("${GITHUB_TOKEN}")).toBe(true);
    expect(isEnvReference("${env:MY_KEY}")).toBe(true);
    expect(isEnvReference("${input:api_key}")).toBe(true);
    expect(isEnvReference("$OPENAI_API_KEY")).toBe(true);
    expect(isEnvReference("<YOUR_TOKEN>")).toBe(true);
    expect(isEnvReference("YOUR_API_KEY_HERE")).toBe(true);
    expect(isEnvReference("changeme")).toBe(true);
    expect(isEnvReference("sk-ant-real1234567890")).toBe(false);
  });

  it("detects secret key names and known secret value formats", () => {
    expect(looksLikeSecretKeyName("Authorization")).toBe(true);
    expect(looksLikeSecretKeyName("GITHUB_TOKEN")).toBe(true);
    expect(looksLikeSecretKeyName("API_KEY")).toBe(true);
    expect(looksLikeSecretKeyName("LOG_LEVEL")).toBe(false);

    expect(looksLikeSecretValue("")).toEqual({ match: false });
    expect(looksLikeSecretValue("${MY_SECRET}")).toEqual({ match: false });
    expect(looksLikeSecretValue("sk-ant-api03-abcdefghijklmnop")).toMatchObject({
      match: true,
      kind: "anthropic-key",
    });
    expect(looksLikeSecretValue("ghp_1234567890abcdefghij123456")).toMatchObject({
      match: true,
      kind: "github-token",
    });
    expect(looksLikeSecretValue("AKIAIOSFODNN7EXAMPLE")).toMatchObject({
      match: true,
      kind: "aws-access-key",
    });
    expect(looksLikeSecretValue("Bearer ${AUTH_TOKEN}")).toEqual({ match: false });
    expect(looksLikeSecretValue("Bearer superSecretTokenValue123")).toMatchObject({
      match: true,
      kind: "auth-header",
    });
    expect(looksLikeSecretValue("https://admin:s3cr3tpass@db.example.com/app")).toMatchObject({
      match: true,
      kind: "url-credentials",
    });
    expect(looksLikeSecretValue("aB9$kLmN2pQrS4tUvW6xYz8!CdEf")).toMatchObject({
      match: true,
      kind: "high-entropy",
    });
    expect(looksLikeSecretValue("550e8400-e29b-41d4-a716-446655440000")).toEqual({ match: false });
    expect(looksLikeSecretValue("/usr/local/bin/some-long-server-binary-name")).toEqual({
      match: false,
    });
  });

  it("redacts config values and records without breaking env references", () => {
    expect(redactConfigValue("GITHUB_TOKEN", "${GITHUB_TOKEN}")).toBe("${GITHUB_TOKEN}");
    expect(redactConfigValue("GITHUB_TOKEN", "literal-secret-val")).toBe(REDACTED);
    expect(redactConfigValue("HOST", "sk-ant-api03-abcdefghijklmnop")).toBe(REDACTED);
    expect(redactConfigValue("HOST", "localhost")).toBe("localhost");

    expect(redactRecord(undefined)).toBeUndefined();
    expect(
      redactRecord({
        API_KEY: "secret12345",
        SAFE_REF: "${API_KEY}",
        PORT: "3000",
      }),
    ).toEqual({
      API_KEY: REDACTED,
      SAFE_REF: "${API_KEY}",
      PORT: "3000",
    });
  });

  it("redacts CLI arguments and inline text secrets", () => {
    expect(redactArgs(undefined)).toBeUndefined();
    expect(
      redactArgs([
        "--api-key",
        "supersecretvalue",
        "--token=${MY_TOK}",
        "--secret=mysecretval",
        "--custom=sk-ant-api03-abcdefghijklmnop",
        "--custom=plainvalue",
        "--flag",
        "--bearer",
        "${REF}",
        "https://user:pass@example.com/mcp",
        "https://user:${PASS}@example.com/mcp",
      ]),
    ).toEqual([
      "--api-key",
      REDACTED,
      "--token=${MY_TOK}",
      `--secret=${REDACTED}`,
      `--custom=${REDACTED}`,
      "--custom=plainvalue",
      "--flag",
      "--bearer",
      "${REF}",
      `https://user:${REDACTED}@example.com/mcp`,
      "https://user:${PASS}@example.com/mcp",
    ]);

    const rawLog =
      "Error using ghp_1234567890abcdefghij123456 Authorization: Bearer abcdefghij12345 " +
      "Authorization: Bearer ${TOKEN} https://u:p@host/api password=myPass123 api_key=${SAFE}";
    const redacted = redactText(rawLog);
    expect(redacted).not.toContain("ghp_1234567890abcdefghij123456");
    expect(redacted).not.toContain("abcdefghij12345");
    expect(redacted).not.toContain(":p@");
    expect(redacted).not.toContain("myPass123");
    expect(redacted).toContain("${TOKEN}");
    expect(redacted).toContain("${SAFE}");
  });
});
