# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `main` (`0.1.x`) | Yes |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, report them privately using [GitHub Security Advisories](https://github.com/bmullis/folio/security/advisories/new) for `bmullis/folio`.

When submitting a report, please include:

- A clear description of the vulnerability and its potential impact
- Steps to reproduce or a minimal proof of concept
- Affected components (e.g., Desktop UI, Daemon HTTP API, MCP server, Kindle Sync, EPUB/PDF Reader)
- Any suggested remediation or mitigation, if known

### Response Timeline

- **Acknowledgment**: Within 72 hours of receiving the report
- **Triage & Assessment**: Within 7 days
- **Fix & Disclosure**: Coordinated with the reporter once a patch is verified and merged

## Security Architecture

Folio is designed as a 100% local-first desktop application with a minimal attack surface:

- **Localhost-only daemon binding**: The local HTTP daemon binds strictly to `127.0.0.1:4747` by default and is never exposed to the public network.
- **Strict path confinement**: Managed ebook files (`booksDir`), cover images (`coversDir`), and wireless SSH Kindle transfers (`remoteRoot`) enforce canonical path confinement to prevent directory traversal.
- **Read-only Calibre import**: Calibre library previews and imports open `metadata.db` in read-only mode and never modify or delete files in your existing Calibre library.
- **Sandboxed EPUB reader**: The native macOS EPUB reader renders chapter content inside a sandboxed `WKWebView` with `allowsContentJavaScript = false` and a restrictive Content Security Policy (`script-src 'none'`).
- **Zero telemetry**: Folio collects no analytics, crash reports, or usage telemetry. External network requests are made only when you explicitly search online metadata providers (Open Library / Google Books) or download a chosen cover image.
