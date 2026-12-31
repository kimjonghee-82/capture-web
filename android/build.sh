#!/bin/bash
# 캡처 자산장 앱(APK)을 만든다. 필요한 것: JDK 17 이상, curl, unzip (예: apt install openjdk-17-jdk-headless curl unzip)
#   ./build.sh          APK 만들기 → android/out/capture-web.apk
#   ./build.sh new-key  서명 키를 처음 한 번만 만들기. 이미 있으면 건드리지 않는다
# 서명 키: android/release.jks (다른 곳에 있으면 CAPTURE_KEY=경로)
# 비밀번호: 환경 변수 CAPTURE_KEY_PASSWORD, 없으면 android/release.pass 파일
# 키와 비밀번호는 저장소에 올리지 않는다. 잃어버리면 이미 설치한 앱을 업데이트할 수 없다.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
KEY=${CAPTURE_KEY:-release.jks}

if [ "${1:-}" = new-key ]; then
  if [ -e "$KEY" ] || [ -e release.pass ]; then echo "이미 키나 비밀번호 파일이 있어 만들지 않았습니다." >&2; exit 1; fi
  (set +o pipefail; LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 40 > release.pass)
  keytool -genkeypair -keystore "$KEY" -storetype PKCS12 -storepass:file release.pass -alias app \
    -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=Capture Book" 2>/dev/null
  echo "키를 만들었습니다. $KEY 와 release.pass 를 안전한 곳에 따로 보관하세요."
  exit
fi

[ -f "$KEY" ] || { echo "서명 키($KEY)가 없습니다. 보관해 둔 키를 가져오세요. 새 키로는 이미 설치한 앱을 업데이트할 수 없습니다." >&2; exit 1; }
if [ -z "${CAPTURE_KEY_PASSWORD:-}" ]; then
  [ -f release.pass ] || { echo "비밀번호가 없습니다. CAPTURE_KEY_PASSWORD 나 release.pass 가 필요합니다." >&2; exit 1; }
  CAPTURE_KEY_PASSWORD=$(tr -d '\r\n' < release.pass)
fi
export CAPTURE_KEY_PASSWORD

# 안드로이드 빌드 도구: 구글에서 버전을 고정해 받고 SHA-256을 확인한다
get() { # 파일 SHA-256 풀 곳
  [ -d "sdk/$3" ] && return
  mkdir -p sdk
  curl -fsSL --retry 3 -o "sdk/$1" "https://dl.google.com/android/repository/$1"
  echo "$2  sdk/$1" | sha256sum -c --quiet -
  rm -rf sdk/tmp; unzip -q "sdk/$1" -d sdk/tmp; mv sdk/tmp/* "sdk/$3"; rm -r sdk/tmp "sdk/$1"
}
get build-tools_r35.0.1_linux.zip 5993499f3229a021b89f87088c57242aeefaa62316bf3d69da7de40bfd5350f1 build-tools
get platform-34-ext7_r03.zip 16fdb74c55e59ae3ef52def135aec713508467bd56d7dabcd8c9be31fa8b20f3 platform
T=sdk/build-tools; JAR=sdk/platform/android.jar

rm -rf out; mkdir -p out/res/drawable-nodpi out/classes out/dex
cp ../icon-512.png out/res/drawable-nodpi/icon_512.png
$T/aapt2 compile --dir res -o out/res.zip
$T/aapt2 compile --dir out/res -o out/icon.zip
$T/aapt2 link -I $JAR --manifest AndroidManifest.xml -A assets --java out/gen -o out/a.apk out/res.zip out/icon.zip
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath $JAR:$T/core-lambda-stubs.jar -encoding UTF-8 -d out/classes $(find src out/gen -name '*.java')
$T/d8 --release --min-api 26 --lib $JAR --output out/dex $(find out/classes -name '*.class')
(cd out/dex && jar uf ../a.apk classes.dex)
$T/zipalign -f 4 out/a.apk out/b.apk
$T/apksigner sign --ks "$KEY" --ks-key-alias app --ks-pass env:CAPTURE_KEY_PASSWORD --v4-signing-enabled false --out out/capture-web.apk out/b.apk
$T/apksigner verify --print-certs --min-sdk-version 26 out/capture-web.apk | grep 'SHA-256' 
$T/aapt2 dump badging out/capture-web.apk | sed -nE "s/.*versionCode='([0-9]+)' versionName='([^']+)'.*/{\"versionCode\":\1,\"versionName\":\"\2\"}/p" > out/version.json
cat out/version.json; ls -l out/capture-web.apk
