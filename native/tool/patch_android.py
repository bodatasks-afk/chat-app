#!/usr/bin/env python3
"""يظبط مشروع أندرويد المولّد من قالب فلاتر: الـapplicationId، التوقيع، الاسم، الأيقونة."""
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANDROID = os.path.join(ROOT, 'android')
APP = os.path.join(ANDROID, 'app')


def fail(msg):
    print('patch_android: ' + msg, file=sys.stderr)
    sys.exit(1)


def patch_gradle():
    kts = os.path.join(APP, 'build.gradle.kts')
    groovy = os.path.join(APP, 'build.gradle')
    if os.path.exists(kts):
        path = kts
        src = open(kts, encoding='utf-8').read()
        src = src.replace('applicationId = "com.chataa.chataa"', 'applicationId = "com.chataa.app"')
        block = (
            'signingConfig = signingConfigs.create("release") {\n'
            '            storeFile = file(System.getenv("KEYSTORE_PATH") ?: "")\n'
            '            storePassword = System.getenv("KEYSTORE_PASSWORD") ?: ""\n'
            '            keyAlias = System.getenv("KEY_ALIAS") ?: ""\n'
            '            keyPassword = System.getenv("KEY_PASSWORD") ?: ""\n'
            '        }'
        )
        src = src.replace('minSdk = flutter.minSdkVersion', 'minSdk = 23')
        src = src.replace('compileSdk = flutter.compileSdkVersion', 'compileSdk = 36')
        if 'signingConfig = signingConfigs.getByName("debug")' in src:
            src = src.replace('signingConfig = signingConfigs.getByName("debug")', block)
        elif 'signingConfigs.create("release")' not in src:
            fail('KTS signing line not found in build.gradle.kts')
    elif os.path.exists(groovy):
        path = groovy
        src = open(groovy, encoding='utf-8').read()
        src = src.replace('applicationId "com.chataa.chataa"', 'applicationId "com.chataa.app"')
        block = (
            'signingConfig signingConfigs.create("release") {\n'
            '            storeFile file(System.getenv("KEYSTORE_PATH"))\n'
            '            storePassword System.getenv("KEYSTORE_PASSWORD")\n'
            '            keyAlias System.getenv("KEY_ALIAS")\n'
            '            keyPassword System.getenv("KEY_PASSWORD")\n'
            '        }'
        )
        src = src.replace('minSdkVersion flutter.minSdkVersion', 'minSdkVersion 23')
        src = src.replace('compileSdkVersion flutter.compileSdkVersion', 'compileSdkVersion 36')
        if 'signingConfig signingConfigs.debug' in src:
            src = src.replace('signingConfig signingConfigs.debug', block)
        elif 'signingConfigs.create("release")' not in src:
            fail('Groovy signing line not found in build.gradle')
    else:
        fail('no app build.gradle(.kts) found')
    open(path, 'w', encoding='utf-8').write(src)
    print('patched ' + os.path.basename(path))


def patch_lint():
    """Lint's vital-release analysis crashes on some plugin sources; skip it for release builds."""
    kts = os.path.join(ANDROID, 'build.gradle.kts')
    groovy = os.path.join(ANDROID, 'build.gradle')
    block = '\nsubprojects {\n    tasks.matching { it.name.startsWith("lintVital") }.configureEach { enabled = false }\n}\n'
    target = kts if os.path.exists(kts) else (groovy if os.path.exists(groovy) else None)
    if target is None:
        print('no root build file, skipping lint patch')
        return
    src = open(target, encoding='utf-8').read()
    if 'lintVital' not in src:
        open(target, 'a', encoding='utf-8').write(block)
    print('lint patch applied')


def patch_manifest():
    path = os.path.join(APP, 'src', 'main', 'AndroidManifest.xml')
    src = open(path, encoding='utf-8').read()
    if 'android.permission.INTERNET' not in src:
        src = src.replace(
            '<application',
            '<uses-permission android:name="android.permission.INTERNET"/>\n    <application',
            1,
        )
    src = re.sub(r'android:label="[^"]*"', 'android:label="محادثات"', src, count=1)
    open(path, 'w', encoding='utf-8').write(src)
    print('patched AndroidManifest.xml')


def patch_icons():
    src = os.path.join(ROOT, '..', 'public', 'icons', 'icon-512.png')
    if not os.path.exists(src):
        print('icon source not found, keeping default')
        return
    res = os.path.join(APP, 'src', 'main', 'res')
    anydpi = os.path.join(res, 'mipmap-anydpi-v26')
    if os.path.isdir(anydpi):
        shutil.rmtree(anydpi)
    for density in ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']:
        target_dir = os.path.join(res, 'mipmap-' + density)
        os.makedirs(target_dir, exist_ok=True)
        for name in ['ic_launcher.png', 'ic_launcher_round.png']:
            shutil.copyfile(src, os.path.join(target_dir, name))
    print('icons copied')


def patch_firebase():
    cfg = os.path.join(APP, 'google-services.json')
    if not os.path.exists(cfg):
        print('no google-services.json, skipping firebase plugin')
        return
    import json as _json
    with open(cfg, encoding='utf-8') as fh:
        _json.load(fh)  # يرمي لو الملف مش JSON صالح

    settings_kts = os.path.join(ANDROID, 'settings.gradle.kts')
    settings_groovy = os.path.join(ANDROID, 'settings.gradle')
    if os.path.exists(settings_kts):
        src = open(settings_kts, encoding='utf-8').read()
        if 'google-services' not in src:
            src = src.replace('plugins {', 'plugins {\n    id("com.google.gms.google-services") version "4.4.2" apply false', 1)
            open(settings_kts, 'w', encoding='utf-8').write(src)
        app_file = os.path.join(APP, 'build.gradle.kts')
        src = open(app_file, encoding='utf-8').read()
        if 'google-services' not in src:
            src = src.replace('plugins {', 'plugins {\n    id("com.google.gms.google-services")', 1)
            open(app_file, 'w', encoding='utf-8').write(src)
    elif os.path.exists(settings_groovy):
        src = open(settings_groovy, encoding='utf-8').read()
        if 'google-services' not in src:
            src = src.replace('plugins {', "plugins {\n    id 'com.google.gms.google-services' version '4.4.2' apply false", 1)
            open(settings_groovy, 'w', encoding='utf-8').write(src)
        app_file = os.path.join(APP, 'build.gradle')
        src = open(app_file, encoding='utf-8').read()
        if 'google-services' not in src:
            src = src.replace('plugins {', "plugins {\n    id 'com.google.gms.google-services'", 1)
            open(app_file, 'w', encoding='utf-8').write(src)
    else:
        fail('no settings.gradle(.kts) found')
    print('firebase gradle plugin applied')


patch_gradle()
patch_lint()
patch_manifest()
patch_icons()
patch_firebase()
