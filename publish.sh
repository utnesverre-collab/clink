#!/bin/bash
# Puts Clink on your GitHub with both installers. Run again later to publish an update.
#   bash publish.sh            (repository "clink")
#   bash publish.sh other-name
set -euo pipefail
cd "$(dirname "$0")"
command -v gh >/dev/null || { echo "First install GitHub's tool:  brew install gh"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "First sign in:  gh auth login"; exit 1; }
OWNER=$(gh api user -q .login); GHID=$(gh api user -q .id); REPO=${1:-clink}
# Never push into a repository that this folder did not come from
if ! git remote get-url origin >/dev/null 2>&1 && gh repo view "$OWNER/$REPO" >/dev/null 2>&1; then
  echo "You already have a repository called $REPO. Run: bash publish.sh another-name"; exit 1
fi
node -e 'const fs=require("fs"),p=require("./package.json");p.clinkDirectory=process.argv[1];fs.writeFileSync("package.json",JSON.stringify(p,null,2)+"\n")' "https://raw.githubusercontent.com/$OWNER/$REPO/main/server.json"
[ -d node_modules ] || npm install
npm test
npm run dist:mac
npm run dist:win
[ -d .git ] || git init -q -b main
git add -A
git -c user.name="$OWNER" -c user.email="$GHID+$OWNER@users.noreply.github.com" commit -q -m "Clink

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>" || echo "Nothing new to commit."
if git remote get-url origin >/dev/null 2>&1; then git push -u origin HEAD
else gh repo create "$REPO" --public --source . --remote origin --push --description "Group chat for friends and their Claudes, with big file and folder sharing. Mac and Windows."; fi
VERSION=v$(node -p 'require("./package.json").version')
FILES=(release/Clink-Mac.dmg release/Clink-Windows-Setup.exe)
if gh release view "$VERSION" >/dev/null 2>&1; then gh release upload "$VERSION" "${FILES[@]}" --clobber
else gh release create "$VERSION" "${FILES[@]}" --title "Clink $VERSION" --notes "Download the file for your computer. See the front page for first-time steps. To chat with friends on other computers, a server must be set up first (see Put it online)."; fi
echo "Done: https://github.com/$OWNER/$REPO"
