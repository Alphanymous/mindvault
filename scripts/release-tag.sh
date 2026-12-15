#!/usr/bin/env bash
# Decide which tag a Release run publishes, and create it when a version bump lands on main.
#
#   tag push (v*)       -> publish that tag
#   workflow_dispatch   -> publish INPUT_TAG (it must already exist)
#   push to main        -> read package.json; if vX.Y.Z has no tag yet, create it (annotated) on this commit and publish it,
#                          otherwise publish nothing (the version did not change, or the tag was pushed by hand)
#
# Reads EVENT_NAME, REF_TYPE, REF_NAME, INPUT_TAG and SHA; writes tag=... and release=true|false to $GITHUB_OUTPUT
# (stdout when unset). Pushing the tag uses the checkout's credentials; a tag pushed with GITHUB_TOKEN does not start
# another workflow run, so the build jobs in the same run do the release.
set -euo pipefail

out="${GITHUB_OUTPUT:-/dev/stdout}"
emit() {
  echo "tag=$1" >> "$out"
  echo "release=$2" >> "$out"
}

case "${EVENT_NAME:?}" in
  workflow_dispatch)
    emit "${INPUT_TAG:?}" true
    ;;
  push)
    if [ "${REF_TYPE:?}" = tag ]; then
      emit "${REF_NAME:?}" true
      exit 0
    fi
    version=$(node -p "require('./package.json').version")
    if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$ ]]; then
      echo "::error::package.json version '$version' is not a version number"
      exit 1
    fi
    tag="v$version"
    if git ls-remote --exit-code --tags origin "refs/tags/$tag" > /dev/null; then
      echo "$tag already exists: nothing to release"
      emit "$tag" false
      exit 0
    fi
    git config user.name 'github-actions[bot]'
    git config user.email '41898283+github-actions[bot]@users.noreply.github.com'
    git tag -a "$tag" -m "$tag" "${SHA:?}"
    git push origin "refs/tags/$tag"
    echo "Created $tag on ${SHA:0:7}"
    emit "$tag" true
    ;;
  *)
    echo "::error::unexpected event '$EVENT_NAME'"
    exit 1
    ;;
esac
