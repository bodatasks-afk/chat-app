#!/usr/bin/env bash
# يجهّز مجلد android من قالب فلاتر الرسمي، وبعدين يظبط الـids والتوقيع والاسم.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d android ]; then
  rm -rf /tmp/scaffold
  flutter create --platforms=android --org com.chataa --project-name chataa --template=app /tmp/scaffold >/dev/null
  cp -r /tmp/scaffold/android ./android
fi

python3 tool/patch_android.py
