import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'demo.dart';
import 'screens/chat.dart';
import 'screens/chats.dart';
import 'screens/login.dart';
import 'store.dart';
import 'theme.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const ChatApp());
}

class ChatApp extends StatelessWidget {
  const ChatApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider<AppState>(
      create: (_) => AppState()..init(),
      child: Consumer<AppState>(
        builder: (context, app, _) {
          return MaterialApp(
            title: app.appName,
            debugShowCheckedModeBanner: false,
            theme: buildTheme(),
            builder: (context, child) => Directionality(
              textDirection: TextDirection.rtl,
              child: child ?? const SizedBox.shrink(),
            ),
            home: !app.ready
                ? const _Splash()
                : (app.user == null
                    ? const LoginScreen()
                    : (kDemo && app.activeChat != null
                        ? ChatScreen(chat: app.activeChat!)
                        : const ChatsScreen())),
          );
        },
      ),
    );
  }
}

class _Splash extends StatelessWidget {
  const _Splash();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(
        child: SizedBox(
          width: 34,
          height: 34,
          child: CircularProgressIndicator(strokeWidth: 3),
        ),
      ),
    );
  }
}
