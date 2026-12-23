import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';

import 'api.dart';

/// تجهيز الإشعارات: بيسجّل توكن الجهاز على السيرفر.
/// لو Firebase مش مضبوط في البناء ده، بيفشل بهدوء والتطبيق بيكمل عادي.
Future<void> initPush(Api api) async {
  try {
    await Firebase.initializeApp();
    final messaging = FirebaseMessaging.instance;
    final settings = await messaging.requestPermission();
    if (settings.authorizationStatus == AuthorizationStatus.denied) return;
    await _register(api, messaging);
    messaging.onTokenRefresh.listen((token) => _send(api, token));
  } catch (_) {
    // مفيش Firebase في البناء ده — مش مشكلة، الإشعارات جوه التطبيق شغالة.
  }
}

Future<void> _register(Api api, FirebaseMessaging messaging) async {
  try {
    final token = await messaging.getToken();
    if (token != null && token.isNotEmpty) await _send(api, token);
  } catch (_) {}
}

Future<void> _send(Api api, String token) async {
  try {
    await api.post('/api/push/device', {'token': token, 'platform': 'android'});
  } catch (_) {}
}
