# Changelog

## 0.2.0 (unreleased)

### Fixed

- TypeScript and JavaScript outlines silently dropped code after `/*` or a backtick in JSX text, after a regex containing quotes inside `${}`, and after `x! / 2`. Conditional types and signatures with generic defaults could be cut short.
- Rust outlines dropped every declaration after a nested block comment containing a quote, and could misread `'\\''` and C strings.
- A file that made a parser throw failed the whole `extract_code_signatures` call. It is now reported as skipped and the other files are returned.

### Security

- More credential files are skipped, including `.envrc`, `.aws/`, service-account JSON, Terraform state backups, `.p8`, kubeconfig, `.htpasswd`, `wp-config.php`, `appsettings.json` and backup copies of secret files.
- Secret-looking values are redacted from search results and outlines. This is best effort; see the README.
- UNC and other out-of-workspace paths are refused before any filesystem lookup, so they no longer contact a remote host.

### Changed

- TypeScript and JavaScript are now read with the TypeScript compiler. `typescript` 5.9 is a runtime dependency. It is loaded on first use, so the first outline in a session takes longer.
- Outlines start with a warning when a reader cannot be sure it saw everything.

## 0.1.0

First public release.
