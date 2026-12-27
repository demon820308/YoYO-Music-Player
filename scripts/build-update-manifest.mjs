import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

function loadEd25519PrivateKey(rawBase64) {
  const seed = Buffer.from(rawBase64.trim(), "base64");
  if (seed.length !== 32) {
    throw new Error(`YOYO_UPDATE_SIGNING_KEY must decode to 32 raw bytes, got ${seed.length}`);
  }
  const der = Buffer.concat([PKCS8_ED25519_PREFIX, seed]);
  return crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
}

export function derivePublicKeyBase64(rawPrivateBase64) {
  const priv = loadEd25519PrivateKey(rawPrivateBase64);
  const pubDer = crypto.createPublicKey(priv).export({ format: "der", type: "spki" });
  return pubDer.subarray(pubDer.length - 32).toString("base64");
}

export function isSemverVersion(raw) {
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(raw || "").trim());
}

function classifyAsset(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith("-setup.exe") || lower.endsWith("_x64-setup.exe")) return "windows-x64-nsis";
  if (lower.endsWith("-portable.zip")) return "windows-x64-portable";
  if (lower.endsWith(".dmg")) return "macos-arm64-dmg";
  if (lower.endsWith(".appimage")) return "linux-x64-appimage";
  if (lower.endsWith(".deb")) return "linux-x64-deb";
  return null;
}

async function fetchJson(url, token) {
  const res = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "YoYO-Music-Release-Bot",
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${url}: ${await res.text()}`);
  }
  return res.json();
}

async function computeRemoteSha256(url, token) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": "YoYO-Music-Release-Bot",
    },
    redirect: "follow",
  });
  if (!res.ok) {
    throw new Error(`Failed to download asset ${url}: HTTP ${res.status}`);
  }
  const hash = crypto.createHash("sha256");
  let bytes = 0;
  for await (const chunk of res.body) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { sha256: hash.digest("hex"), size: bytes };
}

async function main() {
  if (process.argv.includes("--derive-public-key")) {
    const rawKey = (process.env.YOYO_UPDATE_SIGNING_KEY || "").trim();
    if (!rawKey) {
      process.stderr.write("YOYO_UPDATE_SIGNING_KEY is empty\n");
      process.exit(1);
    }
    process.stdout.write(derivePublicKeyBase64(rawKey));
    return;
  }

  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  const tag = (process.env.RELEASE_TAG || "").trim();
  const outDir = process.env.OUT_DIR || "update-manifest-out";
  const signingKeyB64 = (process.env.YOYO_UPDATE_SIGNING_KEY || "").trim();

  if (!repo || !token) {
    throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN are required");
  }

  const releaseUrl = tag
    ? `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`
    : `https://api.github.com/repos/${repo}/releases/latest`;
  const release = await fetchJson(releaseUrl, token);

  const version = String(release.tag_name || "").replace(/^v/i, "").trim();
  if (!isSemverVersion(version)) {
    throw new Error(`Refusing to build update manifest for non-semver tag: ${release.tag_name}`);
  }

  const assets = {};
  for (const item of release.assets || []) {
    const key = classifyAsset(item.name || "");
    if (!key) continue;
    const { sha256, size } = await computeRemoteSha256(item.browser_download_url, token);
    assets[key] = {
      name: item.name,
      size: item.size || size,
      sha256,
      url: item.browser_download_url,
    };
  }
  if (Object.keys(assets).length === 0) {
    throw new Error(`Refusing to build update manifest for ${release.tag_name}: no installable assets found`);
  }

  const manifest = {
    version,
    pub_date: release.published_at || new Date().toISOString(),
    notes: String(release.body || "").trim(),
    release_url: release.html_url || `https://github.com/${repo}/releases/tag/${release.tag_name}`,
    assets,
  };

  fs.mkdirSync(outDir, { recursive: true });
  const jsonBytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8");
  fs.writeFileSync(path.join(outDir, "latest.json"), jsonBytes);

  if (signingKeyB64) {
    const priv = loadEd25519PrivateKey(signingKeyB64);
    const sig = crypto.sign(null, jsonBytes, priv).toString("base64");
    fs.writeFileSync(path.join(outDir, "latest.json.sig"), sig + "\n", "utf8");
    console.log(`Signed latest.json for v${version} (${Object.keys(assets).length} assets)`);
  } else {
    console.warn("WARNING: YOYO_UPDATE_SIGNING_KEY not set; latest.json.sig was not generated.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
