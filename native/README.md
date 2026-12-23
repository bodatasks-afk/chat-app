# كلاينت أندرويد أصلي (Flutter)

الموقع في `public/` هو الويب. المجلد ده كلاينت أندرويد أصلي بيتكلم مع نفس السيرفر
ونفس الـAPI ونفس الـWebSocket، مش تغليف للموقع.

## البناء
البناء بيحصل على GitHub Actions من `.github/workflows/flutter-apk.yml`:
- يولّد مشروع أندرويد من قالب فلاتر (`tool/prepare_android.sh`)
- يظبط `applicationId = com.chataa.app` والتوقيع من أسرار الريبو
- يبني APK موقّع وينشره على tag `native-apk-latest`

لينك التحميل الثابت:
https://github.com/bodatasks-afk/chat-app/releases/download/native-apk-latest/chat-app-native.apk

## التوقيع
مفتاح واحد ثابت لكل النسخ. لو ضاع، مش ممكن تحديث التطبيق على أجهزة المستخدمين.
الأسرار المطلوبة: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
