#!/usr/bin/env python3
"""Put the APK that was just built on a release, and say which build it is.

Two places get it, and both matter:

  * the download page (menasafwataa/Almandoub-app, tag v1.0.0) — the link people install from. It
    is a different repository from this one, so the built-in GITHUB_TOKEN cannot write to it: that
    call needs the RELEASE_TOKEN secret (a token with Contents: read and write on that repository).
  * this repository's own release (tag build-latest) — the copy the build agent can read back when
    it has to check a build, since it cannot read Actions logs.

What it does, in order: delete the old APK from the release (GitHub will not overwrite an asset),
upload the freshly built one, and write the build stamp into the release notes.

The stamp is not decoration. Replacing an asset does not move a release's published_at, so without
it the app would see the same publish date forever and never tell anyone there is a new copy. The
line "build: <iso time>" in the notes is what the app compares its own build time against.

Nothing here is silent: a missing token, a missing release or a refused upload exits non-zero with
a ::error:: line, so a run that cannot publish says so instead of looking green.
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request

API = os.environ.get("GITHUB_API_URL", "https://api.github.com").rstrip("/")
STAMP_FILE = "build-stamp.txt"
APK = "android/app/build/outputs/apk/debug/app-debug.apk"


def fail(message):
    print(f"::error::{message}")
    sys.exit(1)


def call(method, url, token, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {token}")
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=180) as res:
            payload = res.read()
            return res.status, (json.loads(payload) if payload else None)
    except urllib.error.HTTPError as e:
        return e.code, {"error": e.read().decode(errors="replace")[:400]}


def upload_asset(url, token, path):
    """Put the file itself on the release.

    The upload endpoint stores whatever body it is given. Sending base64 inside a JSON envelope (the
    first version of this script did) stores that text as the asset, and the file people download is
    a few megabytes of base64 that Android refuses to install. So: the raw bytes, and the size is
    checked afterwards, because a wrong size is the only sign of that mistake.
    """
    with open(path, "rb") as f:
        body = f.read()
    req = urllib.request.Request(url, data=body, method="POST")
    req.add_header("Authorization", f"Bearer {token}")
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("Content-Type", "application/octet-stream")
    req.add_header("Content-Length", str(len(body)))
    try:
        with urllib.request.urlopen(req, timeout=300) as res:
            payload = res.read()
            return res.status, (json.loads(payload) if payload else None)
    except urllib.error.HTTPError as e:
        return e.code, {"error": e.read().decode(errors="replace")[:400]}


def read_stamp():
    if not os.path.exists(STAMP_FILE):
        fail(f"{STAMP_FILE} is missing: the build did not record which build this APK is")
    fields = {}
    for line in open(STAMP_FILE, encoding="utf-8"):
        key, _, value = line.strip().partition("=")
        if key:
            fields[key.strip()] = value.strip()
    if not fields.get("time"):
        fail(f"{STAMP_FILE} has no build time")
    return fields["time"], fields.get("commit", "")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", required=True, help="OWNER/REPO that holds the release")
    parser.add_argument("--tag", required=True, help="release tag to put the APK on")
    parser.add_argument("--asset", default="app-release.apk", help="file name on the release")
    parser.add_argument("--create", action="store_true", help="create the release when it is missing")
    parser.add_argument(
        "--prerelease",
        action="store_true",
        help="create the release as a prerelease, so GitHub's latest release (the one the app reads) is not this one",
    )
    parser.add_argument("--with-run-link", action="store_true", help="put the Actions run link in the notes")
    args = parser.parse_args()

    token = os.environ.get("RELEASE_TOKEN", "").strip()
    if not token:
        fail(
            f"RELEASE_TOKEN is not set, so the APK was built but {args.repo} {args.tag} still has the "
            "old file. Add a repository secret named RELEASE_TOKEN holding a token with Contents: "
            "read and write on the repository that holds the download page."
        )

    built, commit = read_stamp()
    if not os.path.exists(APK):
        fail(f"{APK} is missing: there is nothing to publish")
    size = os.path.getsize(APK)
    print(f"publishing {APK} ({size} bytes), build {built} {commit} -> {args.repo} {args.tag}")

    status, release = call("GET", f"{API}/repos/{args.repo}/releases/tags/{args.tag}", token)
    if status == 404 and args.create:
        status, release = call(
            "POST",
            f"{API}/repos/{args.repo}/releases",
            token,
            {
                "tag_name": args.tag,
                "name": "آخر نسخة مبنية",
                "body": "نسخة مبنية من الكود تلقائيًا.",
                "prerelease": bool(args.prerelease),
                "make_latest": "false" if args.prerelease else "legacy",
            },
        )
        print(f"created the {args.tag} release ({status})")
    if status == 404:
        fail(f"the release tagged {args.tag} does not exist in {args.repo}")
    if status not in (200, 201):
        fail(f"cannot read the {args.tag} release in {args.repo} ({status}): {release.get('error', '')}")

    # Only the asset this call is about is replaced. A release can hold more than one APK — the
    # workflow's debug build and the release-signed copy the updater serves — and clearing every
    # .apk would let a debug publish delete the file phones are meant to install.
    for asset in release.get("assets", []):
        if (asset.get("name") or "").lower() == args.asset.lower():
            status, _ = call("DELETE", f"{API}/repos/{args.repo}/releases/assets/{asset['id']}", token)
            if status not in (200, 204):
                fail(f"cannot delete the old {asset.get('name')} ({status})")
            print(f"deleted the old {asset.get('name')}")

    upload = (release.get("upload_url") or "").split("{")[0]
    if not upload:
        fail("the release has no upload_url")
    status, asset = upload_asset(f"{upload}?name={args.asset}", token, APK)
    if status not in (200, 201):
        fail(f"cannot upload {args.asset} ({status}): {asset.get('error', '')}")
    if (asset or {}).get("size") != size:
        fail(
            f"the uploaded {args.asset} is {asset.get('size')} bytes but the file on disk is {size}: "
            "the release is holding something other than the APK"
        )
    print(f"uploaded {args.asset} ({asset.get('size')} bytes): {asset.get('browser_download_url', '')}")

    if args.prerelease:
        notes = (
            "نسخة ديبج للتجربة، مش نسخة التحديث اللي التطبيق بيقراها.\n\n"
            f"build: {built}\n"
            f"commit: {commit}\n"
        )
    else:
        notes = "آخر نسخة من برنامج المندوب، مبنية من الكود على طول.\n\n" f"build: {built}\n" f"commit: {commit}\n"
    if args.with_run_link:
        server = os.environ.get("GITHUB_SERVER_URL", "https://github.com")
        repo = os.environ.get("GITHUB_REPOSITORY", "")
        run = os.environ.get("GITHUB_RUN_ID", "")
        if repo and run:
            notes += f"run: {server}/{repo}/actions/runs/{run}\n"
    status, updated = call("PATCH", f"{API}/repos/{args.repo}/releases/{release['id']}", token, body={"body": notes})
    if status != 200:
        fail(f"cannot write the build stamp into the release notes ({status}): {updated.get('error', '')}")

    print(f"{args.repo} {args.tag} now carries build {built} {commit}")
    print(f"download: https://github.com/{args.repo}/releases/latest/download/{args.asset}")


if __name__ == "__main__":
    main()
