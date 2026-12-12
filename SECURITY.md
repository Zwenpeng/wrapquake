# Reporting a security issue

Please use [GitHub private vulnerability reporting](https://github.com/Zwenpeng/wrapquake/security/advisories/new) for sensitive reports. Include the affected version, operating system, impact and a minimal synthetic reproducer. Avoid posting private reports or URLs in public issues.

## Working with reports

- Run the CLI on pages you own or have permission to test. It opens a real browser and the page can execute its own scripts, send requests and react to text changes.
- Use a test environment and synthetic data. The default report contains screenshots. Use `--shots 0` to skip them. Selectors, ignore rules, user-supplied samples and CSS measurements can still identify internal content. The SHA-256 fingerprint checks for changed text. It cannot anonymize short or predictable labels.
- Treat all externally supplied cases, selector strings and agent briefs as untrusted data. Review files before sharing them with people or AI services. Never execute commands copied from page content.
- Use a dedicated output directory. Each run replaces the three report files in that directory.
