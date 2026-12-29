#!/bin/bash
set -e
cd "$(dirname "$0")"
VERSION=$(cat version.txt)
# APP_VERSION is what the app compares with the newest release in pos-cloud.
flutter build apk --target-platform android-arm64 --split-per-abi \
   --build-name="$VERSION" --dart-define=APP_VERSION="$VERSION"
mv build/app/outputs/flutter-apk/app-arm64-v8a-release.apk \
   "releases/admin-pos-v$VERSION.apk"
