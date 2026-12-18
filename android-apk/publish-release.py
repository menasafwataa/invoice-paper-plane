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

One thing is checked before any of that, and it is the reason this guard exists: the certificate
inside the APK. Android refuses to install an APK over a copy signed with a different key, so a
build signed with a second key is not an update, it is an error message on the customer's phone.
The download page carried two identities for a week (vc6-vc9 with the release key, vc10-vc14 with
the pinned key) and the man using the app got the uninstall dialog. Nothing publishes from here
unless the certificate is the pinned one; a build with any other key, or one whose certificate
cannot be read, stops before the old asset is deleted.
"""

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

API = os.environ.get("GITHUB_API_URL", "https://api.github.com").rstrip("/")
STAMP_FILE = "build-stamp.txt"
APK = "android/app/build/outputs/apk/debug/app-debug.apk"
# The certificate every build must carry. android-apk/build.sh already refuses to finish a build
# with another one; this is the same pin on the way out, because the build is not the only way an
# APK reaches this script.
EXPECTED_CERT_SHA256 = "14:B3:CC:C4:59:FF:B2:68:78:28:8A:9D:9A:D9:AA:A0:4F:FD:D0:B7:A1:45:D3:85:E6:70:88:B6:3E:12:03:96"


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


def apk_certificate(path):
    """The SHA-256 fingerprint of the certificate the APK carries, or None when it cannot be read.

    Read out of the file itself, never from a config: the bytes are the only thing Android looks at.
    keytool ships with the JDK the build already used, so this needs nothing else installed.
    """
    java_home = os.environ.get("JAVA_HOME", "")
    keytool = os.path.join(java_home, "bin", "keytool") if java_home else "keytool"
    try:
        out = subprocess.run(
            [keytool, "-printcert", "-jarfile", path],
            capture_output=True,
            text=True,
            timeout=120,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    for line in (out.stdout + out.stderr).splitlines():
        if "SHA256:" in line:
            return line.split("SHA256:", 1)[1].strip()
    return None


def guard_certificate(path):
    found = apk_certificate(path)
    if found is None:
        fail(
            f"the signing certificate cannot be read out of {path}. An unreadable certificate is not "
            "a pass: nothing was published."
        )
    if found.upper() != EXPECTED_CERT_SHA256:
        fail(
            f"{path} is signed with {found}, not the pinned {EXPECTED_CERT_SHA256}. Android refuses to "
            "install it over the copy already on the phone, so publishing it would hand out a build "
            "that cannot be installed. Nothing was published."
        )
    print(f"signing certificate is the pin: {found}")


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
    parser.add_argument("--with-run-link", action="store_true", help="put the Actions run link in the notes")
    parser.add_argument(
        "--draft",
        action="store_true",
        help="create the release as a draft: invisible to everyone else, and the app skips drafts, so it is a holding place for a build and not a release",
    )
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
    # Before the release is touched at all: a refused build must leave the old asset in place.
    guard_certificate(APK)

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
                "draft": bool(args.draft),
            },
        )
        print(f"created the {args.tag} release ({status})")
    if status == 404:
        fail(f"the release tagged {args.tag} does not exist in {args.repo}")
    if status not in (200, 201):
        fail(f"cannot read the {args.tag} release in {args.repo} ({status}): {release.get('error', '')}")

    # Every APK goes: the app takes the first .apk on the release, and two of them is a coin toss.
    for asset in release.get("assets", []):
        if (asset.get("name") or "").lower().endswith(".apk"):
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
