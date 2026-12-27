#!/usr/bin/env bash
# Builds dist/ft-receiver.apk with the Android SDK's own tools; no Gradle.
# Run "npm run build" first. Needs ANDROID_HOME and a JDK.
#
#   DEBUG=1           debuggable build, for android/test.mjs
#   KEYSTORE          signing key (PKCS12, alias "ft"); a throwaway one if unset
#   KEYSTORE_PASSWORD its password
set -euo pipefail
cd "$(dirname "$0")/.."

newest() { ls -d "$ANDROID_HOME/$1"* | grep -E '[0-9.]+$' | sort -V | tail -1; }
tools=$(newest build-tools/)
jar=$(newest platforms/android-)/android.jar
version=$(node -p 'require("./package.json").version')
IFS=. read -r major minor patch <<<"$version"
code=$((major * 10000 + minor * 100 + patch))

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work"/{assets,gen,classes,dex}
cp dist/receiver.html "$work/assets/"

"$tools/aapt2" compile --dir android/res -o "$work/res.zip"
"$tools/aapt2" link -o "$work/ft.apk" -I "$jar" --manifest android/AndroidManifest.xml \
  -A "$work/assets" --java "$work/gen" --min-sdk-version 26 --target-sdk-version 34 \
  --version-code "$code" --version-name "$version" ${DEBUG:+--debug-mode} "$work/res.zip"
find android/src "$work/gen" -name '*.java' -print0 |
  xargs -0 javac -Xlint:-options --release 11 -classpath "$jar" -d "$work/classes"
find "$work/classes" -name '*.class' -print0 |
  xargs -0 "$tools/d8" --release --lib "$jar" --min-api 26 --output "$work/dex"
(cd "$work/dex" && zip -q "$work/ft.apk" classes.dex)

if [[ -z "${KEYSTORE:-}" ]]; then
  KEYSTORE=$work/key.p12
  export KEYSTORE_PASSWORD=throwaway
  keytool -genkeypair -keystore "$KEYSTORE" -storetype PKCS12 -storepass:env KEYSTORE_PASSWORD \
    -alias ft -keyalg RSA -keysize 3072 -validity 10000 -dname CN=ft 2>/dev/null
fi
"$tools/zipalign" -f 4 "$work/ft.apk" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASSWORD --ks-key-alias ft \
  --out dist/ft-receiver.apk "$work/aligned.apk"
rm -f dist/ft-receiver.apk.idsig
"$tools/apksigner" verify --print-certs dist/ft-receiver.apk
ls -l dist/ft-receiver.apk
