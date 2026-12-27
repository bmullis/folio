## Summary

<!-- Briefly describe what this PR changes and why. -->

## Testing / Evidence

<!-- Describe how you verified the changes (commands run, test cases added, screenshots for UI changes). -->

## Checklist

- [ ] `bun run typecheck` passes across all workspace packages
- [ ] `bun test` passes
- [ ] No unsafe `as` type assertions or `!` non-null assertions introduced (untrusted boundaries validated with `@folio/schema`)
- [ ] No personal device names, LAN IPs, MAC addresses, credentials, or hardcoded local user paths included
