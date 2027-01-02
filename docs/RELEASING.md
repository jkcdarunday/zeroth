# Making a release

1. Write what is new under `## Next` in `CHANGELOG.md`, in words for users, and push it to `main`.
2. On GitHub: **Actions → New version → Run workflow**, and choose `patch`, `minor`, `major` or a number. `current` publishes the version that the files have, as for the very first release.

That sets the version everywhere, commits it, makes the tag `v…` and starts **Release**, which

- builds for Linux (x64 and ARM: deb, rpm, pacman, AppImage), Windows (x64: installer and zip) and macOS (Apple silicon and Intel: dmg and zip), and the extension for VS Code,
- opens each packaged app once and keeps a picture of it,
- publishes everything with checksums, `latest.json` (by which Zeroth finds new versions), a Homebrew cask, a winget manifest and a PKGBUILD. Nothing is visible before all of it is there.

**Release** can also be started by hand on a branch: then it only builds, and the packages are at the end of the run's page.
**Check** runs types, tests and the build for every push to `main` and every pull request.

If the repository protects `main`, the bot of GitHub Actions must be allowed to push there, or set the version yourself:

```sh
node scripts/version.mjs minor
git commit -am "Zeroth 0.1.0" && git tag -a v0.1.0 -m "Zeroth 0.1.0" && git push --atomic origin main v0.1.0
```

## Signing

Without certificates everything is built, but Windows and macOS warn about it. With these secrets (Settings → Secrets and variables → Actions) it is signed:

| Secret | What |
|---|---|
| `MAC_CERTIFICATE`, `MAC_CERTIFICATE_PASSWORD` | "Developer ID Application" certificate as `.p12`, in Base64, and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | For Apple's check (notarization) |
| `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` | Certificate for signing code as `.pfx`, in Base64, and its password |

## Package repositories

After a release, **Package repositories** puts its packages into the release `packages`, with the lists for pacman and apt, and the list for dnf on GitHub Pages. It can be run again by hand with the tag of a release. It needs

- a public repository, with **Settings → Pages → Source** set to *GitHub Actions*,
- the secret `PACKAGES_KEY`: the private GPG key, as text and without a password. Its public part is `build/packages.asc`. With another key, everyone who uses the repositories has to trust it anew.

## Good to know

- **Updates need a public repository.** Zeroth asks `releases/latest/download/latest.json` without signing in, and in a private one GitHub answers that there is nothing.
- The Android app has the version of Zeroth. It is built with a key for tests, and signed in a job of its own, which has the real key from the environment `android` (`ANDROID_KEYSTORE`, as base64, and `ANDROID_KEYSTORE_PASSWORD`). Only the main branch and version tags may use it. Keep a copy of that key elsewhere: GitHub does not give it back, and phones take updates only with the same one.
- The plugin for JetBrains is not built there, since it needs an unpacked IntelliJ IDEA: `scripts/jetbrains.sh`.
- The pictures in motion of the README: `scripts/demo.sh`.
