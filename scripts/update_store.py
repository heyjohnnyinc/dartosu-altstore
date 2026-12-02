#!/usr/bin/env python3
"""Rebuild store.json from the latest Dartotsu GitHub releases.

Run by .github/workflows/update-store.yml. Only rewrites store.json when
something changed, so the workflow commits nothing on quiet days.
"""
import json
import os
import re
import sys
import urllib.request

UPSTREAM = "aayush2622/Dartotsu"
BUNDLE_ID = "ani.aayush262.dartotsu"
MIN_OS = "15.0"
KEEP_VERSIONS = 5  # how many past versions AltStore shows
IPA_PATTERN = re.compile(r"ios.*\.ipa$", re.IGNORECASE)
ICON = (
    "https://raw.githubusercontent.com/aayush2622/Dartotsu/main/ios/Runner/"
    "Assets.xcassets/AppIcon.appiconset/Icon-App-1024x1024@1x.png"
)
STORE_PATH = os.path.join(os.path.dirname(__file__), "..", "store.json")


def fetch_releases():
    req = urllib.request.Request(
        f"https://api.github.com/repos/{UPSTREAM}/releases?per_page=20",
        headers={"Accept": "application/vnd.github+json", "User-Agent": "dartotsu-altstore"},
    )
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)


def build_versions(releases):
    versions = []
    for rel in releases:
        if rel.get("draft"):
            continue
        ipa = next((a for a in rel.get("assets", []) if IPA_PATTERN.search(a["name"])), None)
        if not ipa:
            continue
        entry = {
            "version": rel["tag_name"].lstrip("vV"),
            "date": rel["published_at"],
            "localizedDescription": f"Release notes: {rel['html_url']}",
            "downloadURL": ipa["browser_download_url"],
            "size": ipa["size"],
            "minOSVersion": MIN_OS,
        }
        digest = ipa.get("digest") or ""
        if digest.startswith("sha256:"):
            entry["sha256"] = digest.split(":", 1)[1]
        versions.append(entry)
        if len(versions) >= KEEP_VERSIONS:
            break
    return versions


def build_store(versions):
    return {
        "name": "Dartotsu (unofficial source)",
        "identifier": "io.github.dartotsu.altstore.unofficial",
        "subtitle": "Anime, manga and light novels with extensions",
        "description": f"Unofficial source that tracks the official IPA from github.com/{UPSTREAM}.",
        "iconURL": ICON,
        "website": f"https://github.com/{UPSTREAM}",
        "tintColor": "#00BFD8",
        "featuredApps": [BUNDLE_ID],
        "apps": [
            {
                "name": "Dartotsu",
                "bundleIdentifier": BUNDLE_ID,
                "developerName": "aayush2622",
                "subtitle": "Anime, manga and light novel reader",
                "localizedDescription": (
                    "Open source app for anime, manga and light novels. Uses Mangayomi, "
                    "Sora, Tsundoku, LNReader and Aniyomi extensions."
                ),
                "iconURL": ICON,
                "tintColor": "#00BFD8",
                "category": "entertainment",
                "versions": versions,
                "appPermissions": {"entitlements": [], "privacy": {}},
            }
        ],
        "news": [],
    }


def main():
    versions = build_versions(fetch_releases())
    if not versions:
        print("No iOS IPA found in recent releases; leaving store.json alone.")
        return 0
    new_text = json.dumps(build_store(versions), indent=2) + "\n"
    try:
        with open(STORE_PATH, encoding="utf-8") as f:
            old_text = f.read()
    except FileNotFoundError:
        old_text = ""
    if new_text == old_text:
        print(f"Already up to date ({versions[0]['version']}).")
        return 0
    with open(STORE_PATH, "w", encoding="utf-8") as f:
        f.write(new_text)
    print(f"Updated store.json to {versions[0]['version']}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
