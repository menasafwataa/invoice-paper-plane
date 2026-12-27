#!/usr/bin/env python3
"""Put the web build on the download page, from the same commit as the APK.

The phone app and the browser page are two copies of the same code. They were not published
together: the page was served by another build (1.9.385) while the APK on the same site was 1.9.397,
so anyone opening the link saw bugs that were fixed twelve versions earlier, and every report he
sent was about old code. This script is the missing half of the publish step — `build.sh` calls it
right before it publishes the APK, with the same token and the same commit.

What it does: takes the `www/` directory the build just produced, clones the branch the site is
served from (`gh-pages` of the download-page repository), replaces the page's entry (`index.html`)
and its `assets/`, copies the rest of the build over, writes `web-version.json` so the published
build can be named, and pushes one commit.

What it must never do: delete `apk/`. That directory on the same branch is how people download the
APK, and it is not part of the web build. Everything outside `index.html` and `assets/` is left
alone unless the build itself carries a file of that name.

Nothing here is silent: a missing token, a missing build, a refused push or an empty directory exits
non-zero with an `::error::` line, so a run that could not publish the page says so instead of
looking green while the site stays on old code.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

BUILD_BOT_NAME = "build-bot"
BUILD_BOT_EMAIL = "build-bot@users.noreply.github.com"


def fail(message):
    print(f"::error::{message}")
    sys.exit(1)


def git(args, cwd, allow_failure=False):
    result = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if result.returncode != 0 and not allow_failure:
        # The remote URL carries the token, so only the command and git's own words are printed.
        detail = (result.stderr or result.stdout).strip().replace("\n", " ")[:600]
        fail(f"git {args[0]} failed in the web publish: {detail}")
    return result


def remote_url(repo, token, override):
    if override:
        return override
    return f"https://x-access-token:{token}@github.com/{repo}.git"


def entry_bundle(www):
    """The bundle name the page will load: assets/index-<hash>.js, as index.html points at it."""
    index = os.path.join(www, "index.html")
    if not os.path.exists(index):
        fail(f"{www}/index.html is missing: there is no web build to publish")
    with open(index, encoding="utf-8") as handle:
        html = handle.read()
    marker = "assets/index-"
    at = html.find(marker)
    if at < 0:
        fail(
            f"{www}/index.html does not point at an assets/index-*.js bundle, so the page it would "
            "publish has no build in it"
        )
    rest = html[at + len("assets/"):]
    end = rest.find(".js")
    return rest[: end + 3] if end > 0 else ""


def checkout(url, branch, workdir):
    """The branch as it is now, or an empty branch when the site has never been published."""
    clone = git(["clone", "--depth", "1", "--branch", branch, "--no-tags", url, workdir], cwd=None, allow_failure=True)
    if clone.returncode == 0:
        return
    os.makedirs(workdir, exist_ok=True)
    git(["init", "-q"], cwd=workdir)
    git(["remote", "add", "origin", url], cwd=workdir)
    git(["checkout", "-q", "--orphan", branch], cwd=workdir)
    print(f"::notice::the {branch} branch does not exist yet, so this publish creates it")


def copy_build(www, target):
    """Replace the page's entry and assets, and leave everything else on the branch alone."""
    for name in ("assets", "index.html"):
        path = os.path.join(target, name)
        if os.path.isdir(path):
            shutil.rmtree(path)
        elif os.path.exists(path):
            os.remove(path)
    for name in sorted(os.listdir(www)):
        source = os.path.join(www, name)
        destination = os.path.join(target, name)
        if os.path.isdir(source):
            shutil.copytree(source, destination, dirs_exist_ok=True)
        else:
            shutil.copy2(source, destination)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--www", default="www", help="the web build directory")
    parser.add_argument("--repo", default="menasafwataa/Almandoub-app", help="OWNER/REPO that serves the page")
    parser.add_argument("--branch", default="gh-pages", help="branch the page is served from")
    parser.add_argument("--remote-url", default="", help="override the git URL (used by the tests)")
    parser.add_argument("--version", default="", help="version name, e.g. 1.9.397")
    parser.add_argument("--version-code", default="", help="version code, e.g. 397")
    parser.add_argument("--commit", default="", help="the commit this build came from")
    parser.add_argument("--built", default="", help="the build time")
    parser.add_argument("--keep", default="apk", help="comma-separated paths on the branch that must survive")
    parser.add_argument("--expect-bundle", default="", help="the bundle name the build says it made (index-*.js)")
    parser.add_argument(
        "--drop",
        default="sw.js,_headers",
        help="files the build deliberately does not ship; removed from the branch when the build has none",
    )
    parser.add_argument("--retries", type=int, default=2, help="attempts when the push is refused because the branch moved")
    args = parser.parse_args()

    if not os.path.isdir(args.www):
        fail(f"{args.www} does not exist: there is no web build to publish")
    bundle = entry_bundle(args.www)
    if args.expect_bundle and bundle != args.expect_bundle:
        fail(
            f"{args.www}/index.html loads {bundle} but this build says it produced "
            f"{args.expect_bundle}: the directory is not the build that was just made"
        )

    token = os.environ.get("RELEASE_TOKEN", "").strip() or os.environ.get("WEB_DEPLOY_TOKEN", "").strip()
    if not token and not args.remote_url:
        fail(
            "RELEASE_TOKEN is not set, so the web build was made but the page still serves the old "
            "one. Add the token that already publishes the APK (Contents: read and write on the "
            "download-page repository) and run the build again."
        )

    url = remote_url(args.repo, token, args.remote_url)
    kept = [name.strip() for name in args.keep.split(",") if name.strip()]
    version_file = {
        "version": args.version,
        "versionCode": args.version_code,
        "commit": args.commit,
        "bundle": bundle,
        "built": args.built or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }

    last_detail = ""
    for attempt in range(1, max(1, args.retries) + 1):
        workdir = tempfile.mkdtemp(prefix="publish-web-")
        try:
            checkout(url, args.branch, workdir)
            before = {name: os.path.exists(os.path.join(workdir, name)) for name in kept}
            copy_build(args.www, workdir)
            # **اللينك المباشر لشاشة كان بيرجع 404 قديم** (٢٧ ديسمبر ٢٠٢٦): فتح `/parties` بالـURL
            # على GitHub Pages بياخد `404.html` من الفرع، وكان ملف من بناء ١.٩.٣٩٧ بيشاور على أصول
            # اتشالت — فالصفحة تفتح سكلتون فاضي للأبد. `404.html` بقى نسخة من الصفحة الحالية، فالراوتر
            # بيقوم على المسار المطلوب (basepath = /Almandoub-app).
            shell = os.path.join(workdir, "index.html")
            if os.path.exists(shell):
                shutil.copyfile(shell, os.path.join(workdir, "404.html"))
            # **الـservice worker القديم بيفضل يخدم الباندل القديم** (٢٧ ديسمبر ٢٠٢٦): البناء بيشيل
            # `sw.js` قصدًا (الـAPK ملفاته محلية أصلًا)، لكن نسخة قديمة على الفرع بتفضل مسجّلة في
            # المتصفح وتخدم من الكاش — يعني الصفحة تفضل على كود قديم رغم إن الـcommit وصل.
            for name in [item.strip() for item in args.drop.split(",") if item.strip()]:
                if os.path.exists(os.path.join(args.www, name)):
                    continue
                stale = os.path.join(workdir, name)
                if os.path.exists(stale):
                    os.remove(stale)
                    print(f"removed the stale {name} the build does not ship")
            for name, existed in before.items():
                if existed and not os.path.exists(os.path.join(workdir, name)):
                    fail(
                        f"the publish removed {name}/ from {args.branch}, which is not part of the "
                        "web build — the download page would lose it. Nothing was pushed."
                    )
            with open(os.path.join(workdir, "web-version.json"), "w", encoding="utf-8") as handle:
                json.dump(version_file, handle, ensure_ascii=False, indent=2)
                handle.write("\n")

            git(["add", "-A"], cwd=workdir)
            changed = git(["status", "--porcelain"], cwd=workdir).stdout.strip()
            if not changed:
                print(f"::notice::the page already serves this build ({bundle}), so nothing was pushed")
                return
            message = f"web {args.version} (vc{args.version_code}) — {bundle}"
            if args.commit:
                message += f" from {args.commit[:12]}"
            git(
                ["-c", f"user.name={BUILD_BOT_NAME}", "-c", f"user.email={BUILD_BOT_EMAIL}", "commit", "-q", "-m", message],
                cwd=workdir,
            )
            pushed = git(["push", "origin", f"HEAD:{args.branch}"], cwd=workdir, allow_failure=True)
            if pushed.returncode == 0:
                print(f"published the web build {bundle} to {args.repo} {args.branch}")
                print(f"page: https://{args.repo.split('/')[0].lower()}.github.io/{args.repo.split('/')[-1]}/")
                return
            last_detail = (pushed.stderr or pushed.stdout).strip().replace("\n", " ")[:400]
            print(f"::warning::the web push was refused (attempt {attempt}): {last_detail}")
        finally:
            shutil.rmtree(workdir, ignore_errors=True)

    fail(
        f"الويب مش اتنشر — the web build could not be pushed to {args.repo} {args.branch} after "
        f"{args.retries} attempts, so the page keeps serving an older build. "
        f"السبب (last git error): {last_detail or 'no git output'}"
    )


if __name__ == "__main__":
    main()
