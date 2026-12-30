# Tint - project recipes
# Run `just` to see available recipes

# Internal recipes (docs bundle); not in the public copy
import? 'internal.just'

# Exact version: `submit` runs it with the AMO key. Bump with .github/workflows/release.yml
web_ext := "web-ext@10.10.0"

# Default recipe - show help
default:
    @just --list

# Package extension for Firefox AMO submission
package:
    ./package.sh

# Regression checks, side by side: colour logic (Node), and three in headless Firefox: global theme changes, restarts, popup
[parallel]
test: test-logic test-theme test-restart test-popup

# Text contrast, theme counting, events during the start (Node, no browser)
test-logic:
    node tests/theme-logic.cjs

# Window colours survive another extension's global theme (Dark Reader)
test-theme:
    SE_AVOID_STATS=true uv run -q --script tests/global-theme-repro/run.py

# Window colours survive a real Firefox restart, and Tint switched off and on, updated or killed
test-restart:
    uv run -q --script tests/restart/run.py

# Hex codes can be typed into the popup, and Apply colours the window
test-popup:
    uv run -q --script tests/popup/run.py

# Lint the extension with web-ext (same check CI runs)
lint: lint-paths
    npx --yes {{web_ext}} lint --source-dir .

# Fail if a tracked file contains a real absolute home path (public repo)
lint-paths:
    #!/usr/bin/env bash
    set -euo pipefail
    # Keyed on the RUNTIME home/username, never a literal.
    if git grep -nI -F -e "$HOME" -e "/Users/$(id -un)" -- . ; then
      echo "error: tracked file contains a real home path; use a relative path, \$HOME or ~" >&2
      exit 1
    fi

# Lint, then run the regression test
check: lint test

# Bump version (usage: just bump 4.4.4)
bump version:
    @echo "Bumping version to {{version}}..."
    sed -i '' 's/"version": "[^"]*"/"version": "{{version}}"/' manifest.json
    @echo "Updated manifest.json to v{{version}}"
    @grep '"version"' manifest.json

# Build and package with version bump (usage: just release 4.4.4)
release version: (bump version) package
    @echo ""
    @echo "Release {{version}} ready for upload"

# Open Firefox debugging page
debug:
    open "about:debugging#/runtime/this-firefox"

# Validate manifest.json
validate:
    @echo "Validating manifest.json..."
    @python3 -c "import json; json.load(open('manifest.json')); print('✓ Valid JSON')"
    @grep -q '"id":' manifest.json && echo "✓ Has gecko.id" || echo "✗ Missing gecko.id"
    @grep -q '"data_collection_permissions"' manifest.json && echo "✓ Has data_collection_permissions" || echo "✗ Missing data_collection_permissions"

# Show current version
version:
    @grep '"version"' manifest.json | sed 's/.*: "\(.*\)".*/v\1/'

# Git status
status:
    git status --short

# Commit with message (usage: just commit "message")
commit message:
    git add -A
    git commit -m "{{message}}"

# Clean build artifacts
clean:
    rm -f *.xpi *-source.zip
    @echo "Cleaned build artifacts"

# List package contents
inspect:
    @echo "=== XPI Contents ==="
    @unzip -l *.xpi 2>/dev/null | tail -n +4 | head -n -2 || echo "No .xpi file found"

# Show recent git log
log:
    git log --oneline -10

# Full release workflow (usage: just full-release 4.4.4)
full-release version: clean (release version)
    @echo ""
    @echo "=== Release Checklist ==="
    @echo "1. Commit + push; merge dev -> main"
    @echo "2. git tag v{{version}} && git push origin v{{version}}   (CI: lint + build + GH Release)"
    @echo "3. Submit to AMO: web-ext sign --channel listed"
