import path from "node:path";

/** Directories that are dependencies, VCS data, caches or build output. */
export const NOISY_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", "out", "coverage", "target", "vendor",
  ".next", ".nuxt", ".svelte-kit", ".turbo", ".cache", ".parcel-cache", ".gradle", ".idea",
  "__pycache__", ".venv", "venv", ".tox", ".mypy_cache", ".pytest_cache", ".ruff_cache",
]);

const LOCKFILES = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb",
  "cargo.lock", "poetry.lock", "pipfile.lock", "uv.lock", "pdm.lock", "composer.lock",
  "gemfile.lock", "go.sum", "flake.lock", "packages.lock.json",
]);

const BINARY_EXTENSIONS = new Set(
  (
    "png jpg jpeg gif bmp ico webp avif tif tiff psd heic svg " +
    "mp3 mp4 wav ogg flac mov avi mkv webm " +
    "zip gz tgz bz2 xz 7z rar tar jar war nupkg " +
    "exe dll so dylib a lib o obj class pyc pyo pyd wasm node bin dat " +
    "pdf doc docx xls xlsx ppt pptx " +
    "woff woff2 ttf otf eot " +
    "db sqlite sqlite3 parquet onnx pt safetensors npy npz pkl rbxl rbxm"
  ).split(" "),
);

export type SkipReason = "lockfile" | "binary" | "minified" | "secret";

/** Classifies a file by path alone. Returns undefined for files worth reading. */
export function skipReason(file: string): SkipReason | undefined {
  const name = path.basename(file).toLowerCase();
  if (isSecretFile(file)) return "secret";
  if (LOCKFILES.has(name)) return "lockfile";
  if (/[.-]min\.(js|cjs|mjs|css)$|\.(js|cjs|mjs|css)\.map$|\.tsbuildinfo$|\.snap$/.test(name)) return "minified";
  if (BINARY_EXTENSIONS.has(path.extname(name).slice(1))) return "binary";
  return undefined;
}

const SECRET_NAMES = [
  /^\.env([._-].*)?$|\.env$|^\.envrc$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?([._-](?!pub)[\w-]+)?$/,
  /\.(pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx|tfstate|tfvars)$|\.tfstate\.[\w.-]+$|\.tfvars\.json$/,
  /^(\.npmrc|\.pypirc|\.netrc|_netrc|\.git-credentials|\.htpasswd|\.pgpass|\.dockercfg|wp-config\.php)$/,
  /^credentials(\.(json|ya?ml|toml|ini))?$|^secrets?\.(json|ya?ml|toml)$/,
  /service[-_.]?account[\w.-]*\.json$|^client_secret[\w.-]*\.json$/,
  /^kubeconfig(\.(ya?ml|conf))?$|\.kubeconfig$/,
  /^appsettings(\.[\w-]+)*\.json$|^local\.settings\.json$/,
];

/** Folders whose files hold credentials whatever they are called. */
const SECRET_PLACES = /(^|\/)(\.aws\/[^/]+|\.kube\/config|\.docker\/config\.json)$/;

/** Name-based check so credential files are never opened. Contents are redacted separately. */
export function isSecretFile(file: string): boolean {
  const full = file.replaceAll("\\", "/").toLowerCase();
  // A backup of a secret is still a secret.
  const unbacked = full.replace(/(\.(bak|backup|old|orig|save|swp)|~)+$/, "");
  const name = unbacked.slice(unbacked.lastIndexOf("/") + 1);
  if (/\.(example|sample|template|dist)(\.json)?$/.test(name)) return false;
  return SECRET_PLACES.test(unbacked) || SECRET_NAMES.some((pattern) => pattern.test(name));
}

/** Content-based checks for files whose name gave nothing away. */
export function contentSkipReason(content: string): "binary" | "minified" | undefined {
  if (content.slice(0, 8000).includes("\0")) return "binary";
  if (content.length > 5000) {
    let newlines = 1;
    for (let i = content.indexOf("\n"); i !== -1; i = content.indexOf("\n", i + 1)) newlines++;
    if (content.length / newlines > 500) return "minified";
  }
  return undefined;
}
