import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../demo.dart';
import '../store.dart';
import '../theme.dart';
import 'chats.dart';
import 'create.dart';
import 'settings.dart';

/// الهيكل الرئيسي: نفس التابات الأربعة اللي في الموقع
/// (المحادثات، إنشاء، المجموعات، الإعدادات) بشريط زجاجي فوق الخلفية.
class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = kDemo ? demoInitialTab : 0;

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    return Scaffold(
      body: AuroraBackground(
        child: SafeArea(
          bottom: false,
          child: IndexedStack(
            index: _index,
            children: [
              ChatsScreen(embedded: true),
              CreateTab(),
              ChatsScreen(embedded: true, onlyGroups: true),
              SettingsScreen(embedded: true),
            ],
          ),
        ),
      ),
      bottomNavigationBar: ClipRect(
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 24, sigmaY: 24),
          child: Container(
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
            decoration: BoxDecoration(
              color: pal.light ? const Color(0xF2FFFFFF) : const Color(0xB80A0E27),
              border: Border(top: BorderSide(color: pal.glassBorder)),
            ),
            child: SafeArea(
              top: false,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceAround,
                children: [
                  _tab(0, Icons.chat_bubble_outline_rounded, 'المحادثات', app),
                  _tab(1, Icons.add_box_outlined, 'إنشاء', app),
                  _tab(2, Icons.group_outlined, 'المجموعات', app),
                  _tab(3, Icons.settings_outlined, 'الإعدادات', app),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _tab(int i, IconData icon, String label, AppState app) {
    final on = _index == i;
    final color = on ? pal.brand : pal.muted;
    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => setState(() => _index = i),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 23, color: color),
              const SizedBox(height: 2),
              Text(
                label,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: on ? FontWeight.w700 : FontWeight.w500,
                  color: color,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
